// NPC Forge: pure helpers (no DOM, no SillyTavern globals) so they can be tested in Node.

/** Headings treated as a character's relationships section. */
export const RELATIONSHIP_HEADINGS = ['relationships', 'relations', 'ties', 'connections'];

function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Turns one World Info key into a test function.
 * Supports /regex/flags keys like SillyTavern does; plain keys are case-insensitive
 * unless the entry says otherwise.
 */
export function keyMatcher(key, { caseSensitive = false, wholeWords = true } = {}) {
    const raw = String(key ?? '').trim();
    if (!raw) return () => false;
    const rx = raw.match(/^\/(.+)\/([a-z]*)$/s);
    if (rx) {
        try {
            const re = new RegExp(rx[1], rx[2].replace(/g/g, ''));
            return (text) => re.test(text);
        } catch {
            return () => false;
        }
    }
    const flags = caseSensitive ? '' : 'i';
    const body = escapeRegex(raw);
    // Whole-word matching only makes sense for keys made of word characters at both ends.
    const re = wholeWords
        ? new RegExp(`(?:^|[^\\p{L}\\p{N}_])${body}(?:$|[^\\p{L}\\p{N}_])`, flags + 'u')
        : new RegExp(body, flags + 'u');
    return (text) => re.test(text);
}

/** True when any primary key of the entry appears in the text. Secondary-key logic is ignored on purpose: the form is not a chat. */
export function entryMatches(entry, text, globalWholeWords = true) {
    if (!text) return false;
    const opts = {
        caseSensitive: entry.caseSensitive ?? false,
        wholeWords: entry.matchWholeWords ?? globalWholeWords,
    };
    return (entry.key || []).some(k => keyMatcher(k, opts)(text));
}

/** Display title for an entry: its comment (memo), else its first key. */
export function entryTitle(entry) {
    const c = String(entry.comment ?? '').trim();
    if (c) return c;
    const k = (entry.key || []).find(x => String(x).trim());
    return k ? String(k).trim() : `Entry ${entry.uid}`;
}

/**
 * Picks lorebook entries for the prompt within a token budget.
 * Priority: entries tied in the form, then constant entries, then keyword hits
 * (scanned against the form text plus the tied entries' content).
 * @param {object} p
 * @param {Array<{book:string, uid:number, comment?:string, key?:string[], content:string, constant?:boolean, disable?:boolean, order?:number}>} p.entries
 * @param {Set<string>} p.tiedIds ids of the form `${book}::${uid}`
 * @param {string} p.scanText
 * @param {number} p.budget tokens available
 * @param {(text:string)=>Promise<number>|number} p.count token counter
 * @param {boolean} [p.globalWholeWords]
 */
export async function assembleContext({ entries, tiedIds, scanText, budget, count, globalWholeWords = true }) {
    const usable = entries.filter(e => !e.disable && String(e.content ?? '').trim());
    const id = e => `${e.book}::${e.uid}`;
    const byOrder = (a, b) => (b.order ?? 100) - (a.order ?? 100);

    const tied = usable.filter(e => tiedIds.has(id(e)));
    const tiedSet = new Set(tied.map(id));
    const constant = usable.filter(e => e.constant && !tiedSet.has(id(e))).sort(byOrder);
    const scan = [scanText, ...tied.map(e => e.content)].join('\n');
    const taken = new Set([...tiedSet, ...constant.map(id)]);
    const keyword = usable.filter(e => !taken.has(id(e)) && entryMatches(e, scan, globalWholeWords)).sort(byOrder);

    const candidates = [
        ...tied.map(e => ({ entry: e, reason: 'tie' })),
        ...constant.map(e => ({ entry: e, reason: 'constant' })),
        ...keyword.map(e => ({ entry: e, reason: 'keyword' })),
    ];

    const included = [];
    const skipped = [];
    let used = 0;
    for (const c of candidates) {
        const tokens = await count(c.entry.content);
        if (used + tokens <= budget) {
            used += tokens;
            included.push({ ...c, tokens });
        } else {
            skipped.push({ ...c, tokens });
        }
    }
    return { included, skipped, used };
}

/**
 * Finds a markdown section whose heading matches one of `names`.
 * Returns line indexes: [headingLine, endLine) where endLine is the next heading of the same or higher level.
 */
export function findSection(content, names = RELATIONSHIP_HEADINGS) {
    const lines = String(content ?? '').split('\n');
    const wanted = names.map(n => n.toLowerCase());
    const isClosingTag = line => /^\s*<\/[A-Za-z][\w-]*\s*>\s*$/.test(line);
    // 1) A Markdown heading such as "## Relationships". It ends at the next heading of the same or
    //    higher level, or at a closing tag like </npc>.
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
        if (!m) continue;
        const title = m[2].replace(/[*_`:]/g, '').trim().toLowerCase();
        if (!wanted.some(w => title === w || title.startsWith(w + ' ') || title.startsWith(w + '('))) continue;
        const level = m[1].length;
        let end = lines.length;
        for (let j = i + 1; j < lines.length; j++) {
            const h = lines[j].match(/^(#{1,6})\s+/);
            if ((h && h[1].length <= level) || isClosingTag(lines[j])) { end = j; break; }
        }
        return { start: i, end, level, lines };
    }
    // 2) An XML-style block: <relationships> … </relationships> on their own lines.
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/^\s*<([A-Za-z][\w-]*)(?:\s[^>]*)?>\s*$/);
        if (!m || !wanted.includes(m[1].toLowerCase())) continue;
        const close = new RegExp(`^\\s*<\\/${m[1]}\\s*>\\s*$`, 'i');
        for (let j = i + 1; j < lines.length; j++) {
            if (close.test(lines[j])) return { start: i, end: j, level: 0, lines };
        }
    }
    return null;
}

/** Body text of the relationships section (without its heading), or null if absent. */
export function sectionBody(content, names = RELATIONSHIP_HEADINGS) {
    const s = findSection(content, names);
    if (!s) return null;
    return s.lines.slice(s.start + 1, s.end).join('\n').trim();
}

/**
 * Appends `addition` to the end of the named section, keeping everything else intact.
 * Returns the new content, or null when the section does not exist.
 */
export function appendToSection(content, addition, names = RELATIONSHIP_HEADINGS) {
    const s = findSection(content, names);
    if (!s) return null;
    const lines = s.lines.slice();
    let insertAt = s.end;
    while (insertAt > s.start + 1 && lines[insertAt - 1].trim() === '') insertAt--;
    const add = String(addition).replace(/\s+$/, '').split('\n');
    lines.splice(insertAt, 0, ...add);
    return lines.join('\n');
}

/** Title of a profile: the name attribute of its <npc> block, else its first `# ` heading. */
export function extractTitle(markdown) {
    const block = parseNpcBlock(markdown);
    if (block?.name) return block.name;
    const m = String(markdown ?? '').match(/^#\s+(.+?)\s*#*\s*$/m);
    return m ? m[1].replace(/[*_`]/g, '').trim() : '';
}

const NPC_OPEN = /<npc\b([^>]*)>/i;
const NPC_CLOSE = /<\/npc\s*>/i;

function attrValue(attrs, key) {
    const m = String(attrs ?? '').match(new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
    return m ? (m[1] ?? m[2] ?? '').trim() : '';
}

/** Makes a string safe for a double-quoted attribute. */
export function attrText(s) {
    return String(s ?? '').replace(/[<>]/g, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
}

/**
 * Finds the first <npc …> … </npc> block.
 * @returns {null | { name:string, before:string, inner:string, after:string, closed:boolean, end:number }}
 *   `end` is the index just past </npc> (or the text length when the block is unclosed).
 */
export function parseNpcBlock(text) {
    const s = String(text ?? '');
    const open = NPC_OPEN.exec(s);
    if (!open) return null;
    const innerStart = open.index + open[0].length;
    const rest = s.slice(innerStart);
    const close = NPC_CLOSE.exec(rest);
    const innerEnd = close ? innerStart + close.index : s.length;
    const end = close ? innerEnd + close[0].length : s.length;
    return {
        name: attrValue(open[1], 'name'),
        before: s.slice(0, open.index),
        inner: s.slice(innerStart, innerEnd).replace(/^\s*\n/, '').replace(/\s+$/, ''),
        after: s.slice(end),
        closed: !!close,
        end,
    };
}

/**
 * True when the whole text is one complete <npc> or <lore> block. Those go into
 * prompts as they are; anything else gets wrapped in an <entry> block.
 * <lore name="…" type="…"> is the LoreBook Creator standard for non-character entries.
 */
export function isPassThroughBlock(text) {
    const s = String(text ?? '').trim();
    const m = s.match(/^<(npc|lore)\b[^>]*>[\s\S]*<\/\1>$/i);
    if (!m) return false;
    // one close tag, at the very end (count on the original text: some characters change length when lower-cased)
    return (s.match(new RegExp(`</${m[1]}>`, 'gi')) || []).length === 1;
}

export function wrapNpc(name, inner) {
    return `<npc name="${attrText(name) || 'Unnamed'}">\n${String(inner ?? '').trim()}\n</npc>`;
}

/**
 * Turns a model reply (or an old-style Markdown profile) into one <npc name="…"> block,
 * with any "Invented Details" section moved after the closing tag.
 */
export function normalizeProfile(text, fallbackName = '') {
    const s = cleanOutput(text);
    if (!s) return '';
    let name, inner, after = '';
    const block = parseNpcBlock(s);
    if (block) {
        inner = block.inner;
        after = block.after.trim();
        const h1 = inner.match(/^#\s+(.+?)\s*#*\s*$/m);
        name = block.name || (h1 ? h1[1].replace(/[*_`]/g, '').trim() : '') || fallbackName;
        // A leading "# Name" heading repeats the name attribute; drop it.
        if (h1 && inner.trimStart().startsWith(h1[0])) inner = inner.trimStart().slice(h1[0].length);
    } else {
        const h1 = s.match(/^#\s+(.+?)\s*#*\s*$/m);
        name = (h1 ? h1[1].replace(/[*_`]/g, '').trim() : '') || fallbackName;
        inner = h1 ? s.replace(h1[0], '') : s;
    }
    const inv = findSection(inner, ['invented details']);
    if (inv) {
        const lines = inv.lines.slice();
        const section = lines.splice(inv.start, inv.end - inv.start).join('\n').trim();
        inner = lines.join('\n');
        after = [section, after].filter(Boolean).join('\n\n');
    }
    inner = inner.replace(/\n{3,}/g, '\n\n').trim();
    return wrapNpc(name || 'Unnamed', inner) + (after ? `\n\n${after}` : '');
}

/** The profile without notes outside the block and without an "Invented Details" section. */
export function stripInvented(text) {
    const s = String(text ?? '');
    const block = parseNpcBlock(s);
    let out = block && block.closed ? s.slice(0, block.end) : s;
    const inv = findSection(out, ['invented details']);
    if (inv) {
        const lines = inv.lines.slice();
        lines.splice(inv.start, inv.end - inv.start);
        out = lines.join('\n');
    }
    return out.replace(/\s+$/, '');
}

/** Removes reasoning blocks, a wrapping code fence, and stray preamble before the first heading. */
export function cleanOutput(text) {
    let s = String(text ?? '');
    s = s.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
    s = s.trim();
    const fence = s.match(/^```(?:markdown|md|xml|html)?\s*\n([\s\S]*?)\n```\s*$/i);
    if (fence) s = fence[1].trim();
    const tag = s.search(NPC_OPEN);
    if (tag > 0 && tag < 400) s = s.slice(tag);
    else if (tag === -1) {
        const firstHeading = s.search(/^#\s/m);
        if (firstHeading > 0 && firstHeading < 300) s = s.slice(firstHeading);
    }
    // A preamble like "Here you go:\n```xml" was cut off above; drop the fence that closed it.
    if (!/^```/m.test(s.replace(/\n```\s*$/, ''))) s = s.replace(/\n```\s*$/, '');
    return s.trim();
}

/**
 * Parses the reciprocal-lines reply:
 *   === Entry Title ===
 *   - **New NPC** — ...
 * Returns Map(title -> text) for titles that were asked for (case-insensitive).
 */
export function parseReciprocal(text, titles) {
    const out = new Map();
    const lookup = new Map(titles.map(t => [t.toLowerCase(), t]));
    const parts = String(text ?? '').split(/^\s*===\s*(.+?)\s*===\s*$/m);
    for (let i = 1; i < parts.length; i += 2) {
        const title = lookup.get(parts[i].trim().toLowerCase());
        const body = (parts[i + 1] ?? '').trim();
        if (title && body) out.set(title, body);
    }
    return out;
}

/** Splits "a, b; c" into trimmed unique keys. */
export function splitKeys(text) {
    const seen = new Set();
    return String(text ?? '').split(/[,;\n]/).map(s => s.trim()).filter(s => {
        const k = s.toLowerCase();
        if (!s || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}

const EMPTY_VALUE = /^(?:n\/?a|none|unknown|not (?:stated|mentioned|specified|given|shown)|no (?:information|info|details?|evidence)|-+|—|\?+)\.?$/i;

/**
 * Parses the "Fill from chat" reply: one `id: value` line per field, plus `tie: Name | how` lines.
 * Unknown ids and placeholder values ("unknown", "n/a", …) are dropped. Repeated ids are joined with "; ".
 * @param {string} text
 * @param {string[]} ids allowed field ids
 * @returns {{ values: Record<string,string>, ties: {who:string, how:string}[] }}
 */
export function parseExtraction(text, ids) {
    const byLower = new Map(ids.map(id => [id.toLowerCase(), id]));
    const values = {};
    const ties = [];
    const seenTies = new Set();
    for (const raw of String(text ?? '').split('\n')) {
        const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
        const m = line.match(/^([A-Za-z][\w ]*?)\s*:\s*(.+)$/);
        if (!m) continue;
        const key = m[1].trim().toLowerCase().replace(/\s+/g, '');
        let value = m[2].trim();
        if (!value || EMPTY_VALUE.test(value)) continue;
        if (key === 'tie' || key === 'ties' || key === 'relationship') {
            const [who, ...rest] = value.split('|');
            const name = who.trim();
            const how = rest.join('|').trim();
            if (!name || EMPTY_VALUE.test(name) || seenTies.has(name.toLowerCase())) continue;
            seenTies.add(name.toLowerCase());
            ties.push({ who: name, how: EMPTY_VALUE.test(how) ? '' : how });
            continue;
        }
        const id = byLower.get(key);
        if (!id) continue;
        values[id] = values[id] ? `${values[id]}; ${value}` : value;
    }
    return { values, ties };
}

/** Parses "Name — description" lines (also accepts " - ", ":" or "(…)" separators). */
export function parseNameList(text, exclude = []) {
    const skip = new Set(exclude.filter(Boolean).map(s => s.toLowerCase()));
    const out = [];
    const seen = new Set();
    for (const raw of String(text ?? '').split('\n')) {
        const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim();
        if (!line) continue;
        const m = line.match(/^(.+?)\s*(?:—|–|\s-\s|:|\()\s*(.*?)\)?$/);
        const name = (m ? m[1] : line).trim();
        const desc = m ? m[2].trim() : '';
        if (!name || name.length > 60 || seen.has(name.toLowerCase()) || skip.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        out.push({ name, desc });
        if (out.length >= 20) break;
    }
    return out;
}
