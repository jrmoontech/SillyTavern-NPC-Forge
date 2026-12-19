// NPC Forge: generate NPC profiles from a form, grounded in your lorebooks.
import {
    FORM_SCHEMA, DEFAULT_SYSTEM_PROMPT, DEFAULT_FULL_FORMAT, DEFAULT_CONDENSED_FORMAT, DEFAULT_RECIPROCAL_PROMPT,
    DEFAULT_EXTRACT_PROMPT, DEFAULT_NAMES_PROMPT, LEGACY_DEFAULTS,
} from './schema.js';
import {
    assembleContext, entryTitle, findSection, sectionBody, appendToSection, extractTitle, cleanOutput,
    parseReciprocal, splitKeys, parseExtraction, parseNameList,
    parseNpcBlock, normalizeProfile, stripInvented, attrText, isPassThroughBlock,
} from './logic.js';

const MODULE = 'npc_forge';
const LOG = '[NPC Forge]';
const STORE_DRAFT = 'npc_forge_draft';
const STORE_HISTORY = 'npc_forge_history';

// Folder under /scripts/extensions/, worked out from where this file is served (works for any repo name).
const FOLDER = (() => {
    const m = new URL(import.meta.url).pathname.match(/\/scripts\/extensions\/(.+)\/index\.js$/);
    return m ? decodeURIComponent(m[1]) : 'third-party/SillyTavern-NPC-Forge';
})();

const DEFAULTS = Object.freeze({
    profileId: '',
    maxTokens: 3000,
    contextBudget: 6000,
    historySize: 20,
    includeCardByDefault: false,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    fullFormat: DEFAULT_FULL_FORMAT,
    condensedFormat: DEFAULT_CONDENSED_FORMAT,
    reciprocalPrompt: DEFAULT_RECIPROCAL_PROMPT,
    extractPrompt: DEFAULT_EXTRACT_PROMPT,
    namesPrompt: DEFAULT_NAMES_PROMPT,
    chatMessages: 40,
    chatBudget: 12000,
    chatIncludeCard: true,
    lastBook: '',
    formatVersion: 3,
});

const EMPTY_DRAFT = Object.freeze({
    values: {},
    ties: [{ who: '', how: '' }],
    tier: 'Full',
    invented: true,
    extra: '',
    includeCard: null,
    addedBooks: [],
    excludedBooks: [],
    output: '',
    view: 'preview',
});

// ---------- state ----------

let draft = structuredClone(EMPTY_DRAFT);
let draftLoaded = false;
let entriesCache = [];          // entries of the selected books, each with .book
let activeBooks = [];           // [name, source][]
let gen = { running: false, stop: null };
let ui = null;                  // jQuery root of the open popup, or null
let wiModule = null;
let saveDraftSoon = () => {};

const ctx = () => SillyTavern.getContext();
const libs = () => SillyTavern.libs;

function settings() {
    const { extensionSettings } = ctx();
    const saved = extensionSettings[MODULE];
    const s = libs().lodash.merge(structuredClone(DEFAULTS), saved);
    if (saved && (saved.formatVersion ?? 1) < 3) migrateFormats(s, saved.formatVersion ?? 1);
    extensionSettings[MODULE] = s;
    return s;
}

/**
 * Prompts and layouts the user never edited follow the current defaults.
 * v2 switched profiles to <npc> blocks; v3 lets <lore> blocks (LoreBook Creator) pass through.
 */
function migrateFormats(s, from) {
    const kept = [];
    for (const [key, olds] of Object.entries(LEGACY_DEFAULTS)) {
        const cur = String(s[key] ?? '');
        if (cur === DEFAULTS[key]) continue;
        if (olds.includes(cur)) s[key] = DEFAULTS[key];
        else if (cur.trim()) kept.push(key);
    }
    s.formatVersion = 3;
    try { ctx().saveSettingsDebounced(); } catch { /* not ready yet */ }
    if (kept.length) console.info(LOG, 'kept customized settings:', kept);
    const layouts = kept.filter(k => k === 'fullFormat' || k === 'condensedFormat');
    if (from < 2 && layouts.length) {
        setTimeout(() => toastr.info('Profiles now use <npc name="…"> blocks. Your customized profile layout was kept; use Restore default in NPC Forge settings to switch to the new layout.', 'NPC Forge updated', { timeOut: 12000 }), 3000);
    }
}

function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
}

async function getWiModule() {
    if (wiModule) return wiModule;
    try {
        wiModule = await import(new URL('../../../world-info.js', import.meta.url).href);
    } catch (err) {
        console.warn(LOG, 'world-info module not available; global books and entry templates will be limited', err);
        wiModule = {};
    }
    return wiModule;
}

async function countTokens(text) {
    try {
        return await ctx().getTokenCountAsync(String(text ?? ''));
    } catch {
        return Math.ceil(String(text ?? '').length / 3.5);
    }
}

// ---------- draft persistence ----------

async function loadDraft() {
    try {
        const saved = await libs().localforage.getItem(STORE_DRAFT);
        draft = libs().lodash.merge(structuredClone(EMPTY_DRAFT), saved || {});
        if (!Array.isArray(draft.ties) || !draft.ties.length) draft.ties = [{ who: '', how: '' }];
    } catch (err) {
        console.warn(LOG, 'could not load draft', err);
    }
    draftLoaded = true;
}

async function saveDraftNow() {
    if (!draftLoaded) return;
    try {
        await libs().localforage.setItem(STORE_DRAFT, structuredClone(draft));
    } catch (err) {
        console.warn(LOG, 'could not save draft', err);
    }
}

async function getHistory() {
    try {
        return (await libs().localforage.getItem(STORE_HISTORY)) || [];
    } catch {
        return [];
    }
}

async function addHistory(markdown) {
    const list = await getHistory();
    list.unshift({
        id: ctx().uuidv4(),
        date: Date.now(),
        name: extractTitle(markdown) || draft.values.name || 'Untitled',
        markdown,
        form: { values: draft.values, ties: draft.ties, tier: draft.tier, invented: draft.invented, extra: draft.extra },
    });
    list.length = Math.min(list.length, Math.max(1, Number(settings().historySize) || 20));
    await libs().localforage.setItem(STORE_HISTORY, list);
}

// ---------- lorebooks ----------

async function findActiveBooks() {
    const c = ctx();
    const mod = await getWiModule();
    const found = new Map();
    const add = (name, source) => { if (name && !found.has(name)) found.set(name, source); };

    const chars = [];
    if (c.groupId) {
        const group = c.groups.find(g => g.id === c.groupId);
        for (const avatar of group?.members ?? []) {
            const ch = c.characters.find(x => x.avatar === avatar);
            if (ch) chars.push(ch);
        }
    } else if (c.characterId !== undefined && c.characters[c.characterId]) {
        chars.push(c.characters[c.characterId]);
    }
    for (const ch of chars) {
        add(ch?.data?.extensions?.world, 'Character');
        const fileName = String(ch?.avatar ?? '').replace(/\.[^/.]+$/, '');
        mod.world_info?.charLore?.find(e => e.name === fileName)?.extraBooks?.forEach(b => add(b, 'Character'));
    }
    add(c.chatMetadata?.world_info, 'Chat');
    add(c.powerUserSettings?.persona_description_lorebook, 'Persona');
    for (const b of mod.selected_world_info ?? []) add(b, 'Global');

    const existing = new Set(c.getWorldInfoNames());
    return [...found].filter(([name]) => existing.has(name));
}

function selectedBooks() {
    const existing = new Set(ctx().getWorldInfoNames());
    const names = activeBooks.map(([n]) => n).filter(n => !draft.excludedBooks.includes(n));
    for (const b of draft.addedBooks) if (existing.has(b) && !names.includes(b)) names.push(b);
    return names;
}

async function loadEntries(books) {
    const out = [];
    for (const book of books) {
        try {
            const data = await ctx().loadWorldInfo(book);
            for (const e of Object.values(data?.entries ?? {})) out.push({ ...e, book });
        } catch (err) {
            console.warn(LOG, `could not load lorebook "${book}"`, err);
        }
    }
    return out;
}

async function refreshEntries() {
    entriesCache = await loadEntries(selectedBooks());
    renderDatalist();
    renderTies();
}

/** Finds the lorebook entry a tie refers to: by entry title first, then by exact key. */
function resolveTie(who) {
    const w = String(who ?? '').trim().toLowerCase();
    if (!w) return null;
    return entriesCache.find(e => !e.disable && entryTitle(e).toLowerCase() === w)
        ?? entriesCache.find(e => !e.disable && (e.key || []).some(k => String(k).trim().toLowerCase() === w))
        ?? null;
}

// ---------- prompt ----------

/**
 * The active card's description and scenario as a prompt block, or '' when there is none.
 * Uses SillyTavern's own resolver, so chat scenario overrides, group-chat cards and macros apply.
 */
function cardContext() {
    const c = ctx();
    let chid = c.characterId;
    let label = c.characters[chid]?.name;
    if (c.groupId) {
        const group = c.groups.find(g => g.id === c.groupId);
        chid = c.characters.findIndex(x => group?.members?.includes(x.avatar));
        label = group?.name || 'group chat';
        if (chid < 0) return '';
    }
    if (chid === undefined || !c.characters[chid]) return '';
    let fields;
    try {
        fields = c.getCharacterCardFields({ chid });
    } catch (err) {
        console.warn(LOG, 'could not read card fields', err);
        const ch = c.characters[chid];
        fields = { description: c.substituteParams(ch.description || ''), scenario: c.substituteParams(ch.scenario || '') };
    }
    const parts = [];
    if (String(fields.description ?? '').trim()) parts.push(fields.description.trim());
    if (String(fields.scenario ?? '').trim()) parts.push(`Scenario: ${fields.scenario.trim()}`);
    return parts.length ? `<character_card name="${attrText(label)}">\n${parts.join('\n\n')}\n</character_card>` : '';
}

function requestText() {
    const L = [];
    L.push(`Profile tier: ${draft.tier}.`);
    L.push('Anything not listed below is your call, consistent with the setting reference.');
    for (const section of FORM_SCHEMA) {
        const rows = [];
        for (const f of section.fields) {
            if (f.type === 'ties') {
                for (const t of draft.ties) {
                    const who = String(t.who ?? '').trim();
                    const how = String(t.how ?? '').trim();
                    if (!who && !how) continue;
                    const entry = resolveTie(who);
                    const name = who || 'Someone of your choosing';
                    const note = entry ? ' (has an entry in the setting reference)' : '';
                    rows.push(`- ${name}${note}: ${how || 'connection is your call'}`);
                }
            } else {
                const v = String(draft.values[f.id] ?? '').trim();
                if (v) rows.push(`- ${f.prompt || f.label}: ${v}`);
            }
        }
        if (rows.length) L.push('', section.title.toUpperCase(), ...rows);
    }
    return L.join('\n');
}

async function buildPrompt() {
    const c = ctx();
    const s = settings();
    const request = requestText();
    let budget = Number(s.contextBudget) || 0;

    let cardBlock = '';
    if (draft.includeCard ?? s.includeCardByDefault) {
        cardBlock = cardContext();
        if (cardBlock) budget -= await countTokens(cardBlock);
    }

    const tiedIds = new Set();
    for (const t of draft.ties) {
        const e = resolveTie(t.who);
        if (e) tiedIds.add(`${e.book}::${e.uid}`);
    }
    const picked = await assembleContext({
        entries: entriesCache,
        tiedIds,
        scanText: request,
        budget: Math.max(0, budget),
        count: countTokens,
    });

    // Each lorebook entry gets its own tagged block so details stay attached to their subject.
    // Entries that already are <npc> or <lore> blocks go in as they are.
    const ref = picked.included.length
        ? picked.included.map(({ entry }) => {
            const body = c.substituteParams(entry.content).trim();
            return isPassThroughBlock(body)
                ? body
                : `<entry title="${attrText(entryTitle(entry))}">\n${body}\n</entry>`;
        }).join('\n')
        : '(No lorebook entries were provided. Infer the setting from the request.)';

    const format = draft.tier === 'Condensed' ? s.condensedFormat : s.fullFormat;
    const rules = [
        'Reply with one block laid out exactly like this. Put the character\'s full name in the name attribute. Text in {braces} describes what to write there; replace it. Keep the section headings exactly as shown, including "## Relationships". Leave a bullet out only if it truly does not apply.',
    ];
    if (draft.invented) {
        rules.push('After the closing </npc> tag, add "## Invented Details" listing, one bullet each, the consequential details you made up that were not in the request or the setting reference.');
    } else {
        rules.push('Write nothing after the closing </npc> tag.');
    }
    if (String(draft.extra ?? '').trim()) rules.push(`Additional instructions: ${draft.extra.trim()}`);

    const user = [
        '<setting_reference>',
        ref,
        '</setting_reference>',
        cardBlock,
        '<request>',
        request,
        '</request>',
        '<output_format>',
        format,
        '</output_format>',
        rules.join('\n'),
    ].filter(Boolean).join('\n');

    return { system: s.systemPrompt, user, picked, cardIncluded: !!cardBlock };
}

// ---------- generation ----------

function connectionManagerReady() {
    const c = ctx();
    return !c.extensionSettings.disabledExtensions?.includes('connection-manager')
        && Array.isArray(c.extensionSettings.connectionManager?.profiles);
}

/** Sends a system+user prompt via the chosen profile (streaming) or the active connection. */
async function runModel(system, user, maxTokens, onChunk) {
    const c = ctx();
    const profileId = settings().profileId;
    if (profileId && connectionManagerReady()) {
        const ac = new AbortController();
        gen.stop = () => ac.abort();
        const res = await c.ConnectionManagerRequestService.sendRequest(
            profileId,
            [{ role: 'system', content: system }, { role: 'user', content: user }],
            maxTokens,
            { stream: true, signal: ac.signal, extractData: true, includePreset: true },
        );
        if (typeof res === 'function') {
            let text = '';
            try {
                for await (const chunk of res()) {
                    text = chunk.text;
                    onChunk?.(text);
                }
            } catch (err) {
                if (!ac.signal.aborted) throw err;
            }
            return { text, stopped: ac.signal.aborted };
        }
        return { text: res?.content ?? '', stopped: false };
    }
    let stopped = false;
    gen.stop = () => { stopped = true; c.stopGeneration(); };
    try {
        const text = await c.generateRaw({ systemPrompt: system, prompt: user, responseLength: maxTokens });
        return { text, stopped };
    } catch (err) {
        if (stopped) return { text: '', stopped };
        throw err;
    }
}

async function generate() {
    if (gen.running) return;
    gen.running = true;
    updateRunningUi();
    setStatus('Gathering lorebook context…');
    try {
        const { system, user, picked } = await buildPrompt();
        setStatus(`Generating… (${picked.included.length} lorebook entries, ${picked.used} tokens of context)`);
        let lastPaint = 0;
        const { text, stopped } = await runModel(system, user, Number(settings().maxTokens) || 3000, partial => {
            const now = Date.now();
            if (now - lastPaint > 120) {
                lastPaint = now;
                showOutput(cleanOutput(partial), { streaming: true });
            }
        });
        const out = normalizeProfile(text, String(draft.values.name ?? '').trim());
        if (!out) {
            setStatus(stopped ? 'Stopped.' : 'The model returned nothing.');
            if (!stopped) toastr.warning('The model returned an empty reply.', 'NPC Forge');
            showOutput(draft.output);
            return;
        }
        draft.output = out;
        await saveDraftNow();
        await addHistory(out);
        showOutput(out);
        setStatus(stopped ? 'Stopped early; partial profile kept.' : `Done: ${extractTitle(out) || 'profile'} (saved to history).`);
        if (!ui) toastr.success('Your NPC profile is ready. Open NPC Forge to see it.', 'NPC Forge');
    } catch (err) {
        console.error(LOG, err);
        const reason = err?.cause?.message || err?.message || String(err);
        setStatus(`Failed: ${reason}`);
        toastr.error(reason, 'NPC Forge: generation failed');
        showOutput(draft.output);
    } finally {
        gen.running = false;
        gen.stop = null;
        updateRunningUi();
    }
}

// ---------- popup UI ----------

function fieldHtml(f) {
    const id = `npcf_f_${f.id}`;
    const val = esc(draft.values[f.id] ?? '');
    const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
    let control;
    if (f.type === 'textarea') {
        control = `<textarea id="${id}" class="text_pole textarea_compact" data-field="${f.id}" rows="3"${ph}>${val}</textarea>`;
    } else if (f.type === 'select') {
        const opts = ['<option value="">auto</option>', ...f.options.map(o =>
            `<option value="${esc(o)}"${draft.values[f.id] === o ? ' selected' : ''}>${esc(o)}</option>`)];
        control = `<select id="${id}" class="text_pole" data-field="${f.id}">${opts.join('')}</select>`;
    } else if (f.type === 'ties') {
        return `<div class="npcf-field npcf-wide"><div class="npcf-ties-head"><span>Character</span><span>How they're connected</span><span></span></div>
            <div class="npcf-ties"></div>
            <div class="menu_button menu_button_icon npcf-addtie"><i class="fa-solid fa-plus"></i><span>Add tie</span></div>
            <small class="npcf-hint">Type a name: suggestions come from the selected lorebooks, and a <i class="fa-solid fa-link"></i> means the entry will be sent as context. Names not in a lorebook work too. Leave the connection blank and the model works it out.</small></div>`;
    } else {
        control = `<input id="${id}" type="text" class="text_pole" data-field="${f.id}" value="${val}"${ph}>`;
    }
    return `<div class="npcf-field${f.wide ? ' npcf-wide' : ''}"><label for="${id}">${esc(f.label)}</label>${control}</div>`;
}

function popupHtml() {
    const sections = FORM_SCHEMA.map(sec => `
        <details class="npcf-section" open>
            <summary>${esc(sec.title)}</summary>
            <div class="npcf-grid">${sec.fields.map(fieldHtml).join('')}</div>
        </details>`).join('');
    return `
    <div class="npcf">
      <div class="npcf-form">
        <div class="npcf-title"><h3><i class="fa-solid fa-user-plus"></i> NPC Forge</h3>
          <small>Fill in what you know and leave the rest blank; the model decides anything left empty. Your form saves as you type.</small>
          <div class="npcf-row"><div class="menu_button menu_button_icon npcf-fillchat" title="Read recent chat messages and fill in what they say about a character"><i class="fa-solid fa-comments"></i><span>Fill from chat</span></div></div></div>

        <details class="npcf-section" open>
          <summary>Output</summary>
          <div class="npcf-grid">
            <div class="npcf-field"><label>Profile tier</label>
              <div class="npcf-seg" data-name="tier">
                <label><input type="radio" name="npcf_tier" value="Full"> Full</label>
                <label><input type="radio" name="npcf_tier" value="Condensed"> Condensed</label>
              </div></div>
            <div class="npcf-field"><label>&nbsp;</label>
              <label class="checkbox_label"><input type="checkbox" id="npcf_invented"> List invented details at the end</label></div>
            <div class="npcf-field npcf-wide"><label for="npcf_extra">Additional instructions</label>
              <input type="text" id="npcf_extra" class="text_pole" placeholder="e.g. make them morally gray; keep it under 600 words"></div>
          </div>
        </details>

        <details class="npcf-section" open>
          <summary>Setting context</summary>
          <div class="npcf-books"></div>
          <div class="npcf-row">
            <select class="text_pole npcf-addbook"></select>
          </div>
          <label class="checkbox_label"><input type="checkbox" id="npcf_card"> Also send the character card's description and scenario</label>
          <small class="npcf-hint">Useful for world or narrator cards. In group chats this uses the group's combined card fields.</small>
          <small class="npcf-hint">Sent to the model: entries for characters you tie to, constant entries, and entries whose keywords appear in the form, up to the context budget in the extension settings. Use <b>Prompt</b> to see exactly what goes out.</small>
        </details>

        ${sections}

        <div class="npcf-row npcf-formbar">
          <div class="menu_button menu_button_icon npcf-clear"><i class="fa-solid fa-eraser"></i><span>Clear form</span></div>
        </div>
      </div>

      <div class="npcf-out">
        <div class="npcf-toolbar">
          <div class="menu_button menu_button_icon npcf-generate"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Generate</span></div>
          <div class="menu_button menu_button_icon npcf-stop" style="display:none"><i class="fa-solid fa-stop"></i><span>Stop</span></div>
          <div class="npcf-toggle" role="tablist">
            <button type="button" data-view="preview">Preview</button><button type="button" data-view="raw">Markdown</button>
          </div>
        </div>
        <div class="npcf-toolbar npcf-toolbar2">
          <div class="menu_button menu_button_icon npcf-copy" title="Copy markdown"><i class="fa-solid fa-copy"></i><span>Copy</span></div>
          <div class="menu_button menu_button_icon npcf-download" title="Download .md"><i class="fa-solid fa-download"></i><span>.md</span></div>
          <div class="menu_button menu_button_icon npcf-save" title="Save to a lorebook"><i class="fa-solid fa-book-medical"></i><span>Save to lorebook</span></div>
          <div class="menu_button menu_button_icon npcf-history" title="Past generations"><i class="fa-solid fa-clock-rotate-left"></i><span>History</span></div>
          <div class="menu_button menu_button_icon npcf-prompt" title="See the context and prompt that will be sent"><i class="fa-solid fa-magnifying-glass"></i><span>Prompt</span></div>
        </div>
        <div class="npcf-view">
          <div class="npcf-preview mes_text"></div>
          <textarea class="text_pole npcf-raw" spellcheck="false" placeholder="The generated profile appears here. You can edit it in this Markdown view."></textarea>
        </div>
        <small class="npcf-status"></small>
      </div>
    </div>`;
}

function markdownToHtml(md) {
    const { showdown, DOMPurify } = libs();
    const conv = new showdown.Converter({ tables: true, strikethrough: true, simpleLineBreaks: false, openLinksInNewWindow: true });
    return DOMPurify.sanitize(conv.makeHtml(md || ''));
}

/** Renders a profile: the <npc> block as a framed card with its tags shown, Markdown inside. */
function renderMarkdown(md) {
    const block = parseNpcBlock(md);
    if (!block) return markdownToHtml(md);
    const parts = [];
    if (block.before.trim()) parts.push(markdownToHtml(block.before));
    parts.push(`<div class="npcf-npc">
        <div class="npcf-npc-tag">&lt;npc name="${esc(block.name)}"&gt;</div>
        ${block.name ? `<h1>${esc(block.name)}</h1>` : ''}
        ${markdownToHtml(block.inner)}
        <div class="npcf-npc-tag">${block.closed ? '&lt;/npc&gt;' : '…'}</div>
    </div>`);
    if (block.after.trim()) parts.push(`<div class="npcf-after">${markdownToHtml(block.after)}</div>`);
    return parts.join('');
}

function showOutput(md, { streaming = false } = {}) {
    if (!ui) return;
    const text = md ?? '';
    const raw = ui.find('.npcf-raw');
    if (streaming || raw.val() !== text) raw.val(text);
    ui.find('.npcf-preview').html(text ? renderMarkdown(text)
        : '<p class="npcf-empty">Nothing generated yet. Fill in the form and press <b>Generate</b>.</p>');
    if (streaming) {
        const view = ui.find(draft.view === 'raw' ? '.npcf-raw' : '.npcf-view');
        view.scrollTop(view.prop('scrollHeight'));
    }
}

function setView(view) {
    draft.view = view === 'raw' ? 'raw' : 'preview';
    if (!ui) return;
    ui.find('.npcf-toggle button').each(function () {
        $(this).toggleClass('active', $(this).data('view') === draft.view);
    });
    ui.find('.npcf-preview').toggle(draft.view === 'preview');
    ui.find('.npcf-raw').toggle(draft.view === 'raw');
}

function setStatus(text) {
    ui?.find('.npcf-status').text(text || '');
}

function updateRunningUi() {
    if (!ui) return;
    ui.find('.npcf-generate').toggle(!gen.running);
    ui.find('.npcf-stop').toggle(gen.running);
    ui.find('.npcf-raw').prop('readonly', gen.running);
}

function renderBooks() {
    if (!ui) return;
    const box = ui.find('.npcf-books').empty();
    const all = ctx().getWorldInfoNames();
    const rows = [
        ...activeBooks.map(([name, source]) => ({ name, source, checked: !draft.excludedBooks.includes(name) })),
        ...draft.addedBooks.filter(b => all.includes(b) && !activeBooks.some(([n]) => n === b))
            .map(name => ({ name, source: 'Added', checked: true })),
    ];
    if (!rows.length) {
        box.append('<small class="npcf-hint">No lorebooks are active for this chat. Add one below, or generate without setting context.</small>');
    }
    for (const r of rows) {
        const row = $(`<label class="checkbox_label npcf-book"><input type="checkbox"${r.checked ? ' checked' : ''}>
            <span>${esc(r.name)}</span><small class="npcf-tag">${esc(r.source)}</small></label>`);
        row.find('input').on('change', async function () {
            const on = $(this).prop('checked');
            if (r.source === 'Added') {
                if (!on) draft.addedBooks = draft.addedBooks.filter(b => b !== r.name);
            } else {
                draft.excludedBooks = draft.excludedBooks.filter(b => b !== r.name);
                if (!on) draft.excludedBooks.push(r.name);
            }
            saveDraftSoon();
            renderBooks();
            await refreshEntries();
        });
        box.append(row);
    }
    const shown = new Set(rows.map(r => r.name));
    const sel = ui.find('.npcf-addbook').empty().append('<option value="">+ Add another lorebook…</option>');
    for (const name of all) if (!shown.has(name)) sel.append(`<option value="${esc(name)}">${esc(name)}</option>`);
    sel.toggle(all.some(n => !shown.has(n)));
}

function renderDatalist() {
    if (!ui) return;
    let dl = ui.find('#npcf_cast');
    if (!dl.length) dl = $('<datalist id="npcf_cast"></datalist>').appendTo(ui);
    const seen = new Set();
    const opts = [];
    for (const e of entriesCache) {
        if (e.disable) continue;
        const title = entryTitle(e);
        const k = title.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        opts.push(`<option value="${esc(title)}">${esc(e.book)}</option>`);
    }
    dl.html(opts.join(''));
}

function renderTies() {
    if (!ui) return;
    const box = ui.find('.npcf-ties').empty();
    draft.ties.forEach((tie, i) => {
        const row = $(`<div class="npcf-tie">
            <input type="text" class="text_pole npcf-who" list="npcf_cast" placeholder="Name" value="${esc(tie.who)}">
            <input type="text" class="text_pole npcf-how" placeholder="e.g. served under her; still owes her a favor" value="${esc(tie.how)}">
            <span class="npcf-link"></span>
            <div class="menu_button npcf-x" title="Remove"><i class="fa-solid fa-xmark"></i></div>
        </div>`);
        const paintLink = () => {
            const e = resolveTie(row.find('.npcf-who').val());
            row.find('.npcf-link').html(e
                ? `<i class="fa-solid fa-link" title="Linked to “${esc(entryTitle(e))}” in ${esc(e.book)}"></i>`
                : '');
        };
        row.find('.npcf-who').on('input change', function () { tie.who = String($(this).val()); paintLink(); saveDraftSoon(); });
        row.find('.npcf-how').on('input', function () { tie.how = String($(this).val()); saveDraftSoon(); });
        row.find('.npcf-x').on('click', () => {
            draft.ties.splice(i, 1);
            if (!draft.ties.length) draft.ties.push({ who: '', how: '' });
            saveDraftSoon();
            renderTies();
        });
        paintLink();
        box.append(row);
    });
}

function fillForm() {
    if (!ui) return;
    ui.find('[data-field]').each(function () {
        $(this).val(draft.values[$(this).data('field')] ?? '');
    });
    ui.find(`input[name=npcf_tier][value="${draft.tier === 'Condensed' ? 'Condensed' : 'Full'}"]`).prop('checked', true);
    ui.find('#npcf_invented').prop('checked', !!draft.invented);
    ui.find('#npcf_extra').val(draft.extra ?? '');
    ui.find('#npcf_card').prop('checked', !!(draft.includeCard ?? settings().includeCardByDefault));
    renderTies();
}

function bindPopup() {
    ui.on('input change', '[data-field]', function () {
        draft.values[$(this).data('field')] = String($(this).val());
        saveDraftSoon();
    });
    ui.on('change', 'input[name=npcf_tier]', function () { draft.tier = String($(this).val()); saveDraftSoon(); });
    ui.find('#npcf_invented').on('change', function () { draft.invented = $(this).prop('checked'); saveDraftSoon(); });
    ui.find('#npcf_extra').on('input', function () { draft.extra = String($(this).val()); saveDraftSoon(); });
    ui.find('#npcf_card').on('change', function () { draft.includeCard = $(this).prop('checked'); saveDraftSoon(); });
    ui.find('.npcf-addbook').on('change', async function () {
        const name = String($(this).val());
        if (!name) return;
        if (activeBooks.some(([n]) => n === name)) draft.excludedBooks = draft.excludedBooks.filter(b => b !== name);
        else if (!draft.addedBooks.includes(name)) draft.addedBooks.push(name);
        saveDraftSoon();
        renderBooks();
        await refreshEntries();
    });
    ui.find('.npcf-addtie').on('click', () => {
        draft.ties.push({ who: '', how: '' });
        renderTies();
        ui.find('.npcf-who').last().trigger('focus');
    });
    ui.find('.npcf-clear').on('click', async () => {
        const ok = await ctx().Popup.show.confirm('Clear the form?', 'The generated profile stays, and past generations stay in History.');
        if (!ok) return;
        const keep = { output: draft.output, view: draft.view, addedBooks: draft.addedBooks, excludedBooks: draft.excludedBooks };
        draft = Object.assign(structuredClone(EMPTY_DRAFT), keep);
        await saveDraftNow();
        fillForm();
    });
    ui.find('.npcf-generate').on('click', generate);
    ui.find('.npcf-stop').on('click', () => gen.stop?.());
    ui.find('.npcf-toggle button').on('click', function () { setView($(this).data('view')); saveDraftSoon(); });
    ui.find('.npcf-raw').on('input', function () {
        if (gen.running) return;
        draft.output = String($(this).val());
        ui.find('.npcf-preview').html(renderMarkdown(draft.output));
        saveDraftSoon();
    });
    ui.find('.npcf-copy').on('click', async () => {
        if (!draft.output) return toastr.info('Nothing to copy yet.');
        try {
            await navigator.clipboard.writeText(draft.output);
            toastr.success('Markdown copied.');
        } catch {
            setView('raw');
            ui.find('.npcf-raw').trigger('focus').trigger('select');
            toastr.info('Selected the markdown: press Ctrl/Cmd+C.');
        }
    });
    ui.find('.npcf-download').on('click', () => {
        if (!draft.output) return toastr.info('Nothing to download yet.');
        const name = (extractTitle(draft.output) || 'npc').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '_') || 'npc';
        const url = URL.createObjectURL(new Blob([draft.output], { type: 'text/markdown' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: `${name}.md` });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    ui.find('.npcf-save').on('click', openSaveDialog);
    ui.find('.npcf-fillchat').on('click', openFillFromChat);
    ui.find('.npcf-history').on('click', openHistory);
    ui.find('.npcf-prompt').on('click', openPromptViewer);
}

async function openForge() {
    if (ui) return;
    const c = ctx();
    if (!draftLoaded) await loadDraft();
    const root = $(popupHtml());
    const popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', {
        wide: true,
        large: true,
        okButton: 'Close',
        allowVerticalScrolling: false,
        allowEscapeClose: false,     // one Escape won't close it; a double Escape asks first
        animation: 'fast',
        onClose: async () => {
            await saveDraftNow();
            ui = null;
        },
    });
    $(popup.dlg).addClass('npcf-popup');
    // show() attaches the dialog to the page; until then its contents live in a detached
    // template document where jQuery's show/hide/toggle throw. So show first, then fill.
    const shown = popup.show();
    ui = root;
    try {
        bindPopup();
        fillForm();
        setView(draft.view);
        showOutput(draft.output);
        updateRunningUi();
        if (gen.running) setStatus('Generating…');
        activeBooks = await findActiveBooks();
        renderBooks();
        await refreshEntries();
    } catch (err) {
        console.error(LOG, 'could not open', err);
        toastr.error(err?.message || String(err), 'NPC Forge: could not open');
        await popup.complete(c.POPUP_RESULT.CANCELLED);
        ui = null;
        return;
    }
    await shown;
}

// ---------- fill from chat ----------

/** Recent visible chat messages as "Name: text" lines, newest kept first, within the token budget. */
async function chatTranscript(maxMessages, budget) {
    const { chat } = ctx();
    const picked = [];
    let used = 0;
    for (let i = chat.length - 1; i >= 0 && picked.length < maxMessages; i--) {
        const m = chat[i];
        if (!m || m.is_system || !String(m.mes ?? '').trim()) continue;
        const line = `${m.name || (m.is_user ? 'User' : 'Character')}: ${String(m.mes).trim()}`;
        const tokens = await countTokens(line);
        if (picked.length && used + tokens > budget) break;
        used += tokens;
        picked.unshift(line);
    }
    return { text: picked.join('\n\n'), count: picked.length, tokens: used };
}

function extractableFields() {
    return FORM_SCHEMA.flatMap(sec => sec.fields.filter(f => f.type !== 'ties' && f.extract !== false)
        .map(f => ({ ...f, section: sec.title })));
}

async function openFillFromChat() {
    const c = ctx();
    const s = settings();
    if (!c.chat?.some(m => !m.is_system && String(m.mes ?? '').trim())) return toastr.info('This chat has no messages to read yet.');
    if (gen.running) return toastr.info('Wait for the current generation to finish.');

    const fields = extractableFields();
    const root = $(`<div class="npcf-viewer npcf-fillbox">
        <h3>Fill from chat</h3>
        <small class="npcf-hint">Sends the most recent chat messages to the model and fills in only what they say about one character. Lorebooks are not sent. You review everything before it goes into the form.</small>
        <div class="npcf-grid">
          <div class="npcf-field npcf-wide"><label>Character</label>
            <div class="npcf-row npcf-nowrap"><input type="text" class="text_pole npcf-c-name" placeholder="Who to profile, as they're named in the chat" value="${esc(draft.values.name ?? '')}">
            <div class="menu_button menu_button_icon npcf-c-find" title="Ask the model who appears in the chat"><i class="fa-solid fa-users"></i><span>Find names</span></div></div>
            <div class="npcf-chips"></div></div>
          <div class="npcf-field"><label>Recent messages to read</label><input type="number" min="1" max="500" class="text_pole npcf-c-count" value="${Number(s.chatMessages) || 40}"></div>
          <div class="npcf-field"><label>&nbsp;</label><label class="checkbox_label"><input type="checkbox" class="npcf-c-card"${s.chatIncludeCard ? ' checked' : ''}> Include the character card (setting context)</label></div>
        </div>
        <div class="npcf-row"><div class="menu_button menu_button_icon npcf-c-run"><i class="fa-solid fa-magnifying-glass"></i><span>Read the chat</span></div>
          <small class="npcf-c-status"></small></div>
        <div class="npcf-c-results"></div>
    </div>`);

    let results = null;
    const status = t => root.find('.npcf-c-status').text(t || '');

    const remember = () => {
        const n = Number(root.find('.npcf-c-count').val());
        if (Number.isFinite(n) && n > 0) s.chatMessages = Math.min(500, Math.round(n));
        s.chatIncludeCard = root.find('.npcf-c-card').prop('checked');
        c.saveSettingsDebounced();
    };

    const sources = async () => {
        remember();
        const tr = await chatTranscript(s.chatMessages, Number(s.chatBudget) || 12000);
        const card = s.chatIncludeCard ? cardContext() : '';
        const head = [card, `<transcript messages="${tr.count}">`, tr.text, '</transcript>'].filter(Boolean).join('\n');
        return { head, tr };
    };

    const busy = (btn, on, label) => {
        gen.running = on;
        btn.toggleClass('disabled', on).find('span').text(label);
        if (!on) gen.stop = null;
    };

    root.find('.npcf-c-find').on('click', async function () {
        if (gen.running) return;
        const btn = $(this);
        busy(btn, true, 'Looking…');
        try {
            const { head, tr } = await sources();
            status(`Reading ${tr.count} messages…`);
            const player = c.name1 ? `\nThe player character is ${c.name1}.` : '';
            const { text } = await runModel(s.namesPrompt + player, head, 500);
            const names = parseNameList(cleanOutput(text), [c.name1]);
            const chips = root.find('.npcf-chips').empty();
            if (!names.length) status('No names found.');
            else status('Pick one:');
            for (const n of names) {
                $(`<div class="menu_button npcf-chip" title="${esc(n.desc)}">${esc(n.name)}</div>`)
                    .on('click', () => root.find('.npcf-c-name').val(n.name))
                    .appendTo(chips);
            }
        } catch (err) {
            console.error(LOG, err);
            status(`Failed: ${err?.cause?.message || err?.message || err}`);
        } finally {
            busy(btn, false, 'Find names');
        }
    });

    root.find('.npcf-c-run').on('click', async function () {
        if (gen.running) return;
        const target = String(root.find('.npcf-c-name').val()).trim();
        if (!target) return toastr.info('Type or pick the character to profile first.');
        const btn = $(this);
        busy(btn, true, 'Reading…');
        try {
            const { head, tr } = await sources();
            status(`Reading ${tr.count} messages (${tr.tokens} tokens)…`);
            const fieldList = fields.map(f => `${f.id} — ${f.label}${f.placeholder && f.placeholder !== 'auto' ? ` (${f.placeholder})` : ''}`).join('\n');
            const user = [
                head,
                `<target>${target}</target>`,
                '<fields>',
                fieldList,
                '</fields>',
                'Reply format:',
                'One line per field the transcript gives evidence for: `id: value`. Keep each value on one line and combine several details with semicolons. "background" can summarize anything the transcript reveals about their history; "secrets" only what the transcript shows them hiding.',
                'For each relationship with another named character, add a line: `tie: Other name | how they are connected`.',
                'Write nothing else.',
            ].join('\n');
            const { text } = await runModel(s.extractPrompt, user, 1500);
            results = parseExtraction(cleanOutput(text), fields.map(f => f.id));
            if (!results.values.name) results.values.name = target;
            renderResults();
            const n = Object.keys(results.values).length + results.ties.length;
            status(n ? `Found ${n} details. Untick anything you don't want, edit if needed, then press Apply.` : 'Nothing found about that character.');
        } catch (err) {
            console.error(LOG, err);
            status(`Failed: ${err?.cause?.message || err?.message || err}`);
        } finally {
            busy(btn, false, 'Read the chat');
        }
    });

    function renderResults() {
        const box = root.find('.npcf-c-results').empty();
        if (!results) return;
        const rows = [];
        for (const f of fields) {
            const v = results.values[f.id];
            if (!v) continue;
            const current = String(draft.values[f.id] ?? '').trim();
            rows.push(`<tr data-id="${esc(f.id)}">
                <td><input type="checkbox"${current ? '' : ' checked'}></td>
                <td>${esc(f.label)}</td>
                <td><textarea class="text_pole" rows="1">${esc(v)}</textarea>${current ? `<small class="npcf-hint">Now: ${esc(current)}</small>` : ''}</td></tr>`);
        }
        const existing = new Set(draft.ties.map(t => String(t.who ?? '').trim().toLowerCase()).filter(Boolean));
        results.ties.forEach((t, i) => {
            const dupe = existing.has(t.who.toLowerCase());
            rows.push(`<tr data-tie="${i}">
                <td><input type="checkbox"${dupe ? '' : ' checked'}></td>
                <td>Tie: ${esc(t.who)}</td>
                <td><textarea class="text_pole" rows="1">${esc(t.how)}</textarea>${dupe ? '<small class="npcf-hint">Already in your ties.</small>' : ''}</td></tr>`);
        });
        if (rows.length) {
            box.append(`<table class="npcf-c-table"><thead><tr><th></th><th>Field</th><th>From the chat</th></tr></thead><tbody>${rows.join('')}</tbody></table>
                <small class="npcf-hint">Fields you've already filled in start unticked, so nothing is overwritten unless you tick it.</small>`);
        }
    }

    const popup = new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Apply to form', cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true, leftAlign: true,
    });
    const result = await popup.show();
    gen.stop?.();
    if (result !== c.POPUP_RESULT.AFFIRMATIVE || !results) return;

    let applied = 0;
    root.find('.npcf-c-table tbody tr').each(function () {
        const row = $(this);
        if (!row.find('input[type=checkbox]').prop('checked')) return;
        const value = String(row.find('textarea').val() ?? '').trim();
        if (row.data('id') !== undefined) {
            if (!value) return;
            draft.values[String(row.data('id'))] = value;
            applied++;
        } else {
            const tie = results.ties[Number(row.data('tie'))];
            const blank = draft.ties.find(t => !String(t.who ?? '').trim() && !String(t.how ?? '').trim());
            if (blank) Object.assign(blank, { who: tie.who, how: value });
            else draft.ties.push({ who: tie.who, how: value });
            applied++;
        }
    });
    await saveDraftNow();
    fillForm();
    setStatus(applied ? `Filled ${applied} field${applied === 1 ? '' : 's'} from the chat.` : 'Nothing applied.');
}

// ---------- prompt viewer ----------

async function openPromptViewer() {
    const c = ctx();
    const { system, user, picked, cardIncluded } = await buildPrompt();
    const row = (p) => `<tr><td>${esc(entryTitle(p.entry))}</td><td>${esc(p.entry.book)}</td><td>${esc(p.reason)}</td><td>${p.tokens}</td></tr>`;
    const html = $(`<div class="npcf-viewer">
        <h3>What will be sent</h3>
        <p>${picked.included.length} lorebook entries, ${picked.used} tokens of context (budget ${settings().contextBudget})${cardIncluded ? ', plus the character card' : ''}.</p>
        ${picked.included.length ? `<table><thead><tr><th>Entry</th><th>Book</th><th>Why</th><th>Tokens</th></tr></thead><tbody>${picked.included.map(row).join('')}</tbody></table>` : ''}
        ${picked.skipped.length ? `<p><b>Left out (over budget):</b></p><table><tbody>${picked.skipped.map(row).join('')}</tbody></table>` : ''}
        <details><summary>System prompt</summary><pre>${esc(system)}</pre></details>
        <details open><summary>User prompt</summary><pre>${esc(user)}</pre></details>
        <div class="menu_button menu_button_icon npcf-copyprompt"><i class="fa-solid fa-copy"></i><span>Copy full prompt</span></div>
    </div>`);
    html.find('.npcf-copyprompt').on('click', async () => {
        try {
            await navigator.clipboard.writeText(`${system}\n\n${user}`);
            toastr.success('Prompt copied.');
        } catch {
            toastr.warning('Clipboard not available here.');
        }
    });
    await new c.Popup(html, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, leftAlign: true, okButton: 'Close' }).show();
}

// ---------- history ----------

async function openHistory() {
    const c = ctx();
    const list = await getHistory();
    const root = $('<div class="npcf-viewer npcf-historylist"><h3>History</h3></div>');
    if (!list.length) root.append('<p>No generations yet.</p>');
    const popup = new c.Popup(root, c.POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true, leftAlign: true, okButton: 'Close' });
    for (const item of list) {
        const when = new Date(item.date).toLocaleString();
        const row = $(`<div class="npcf-hrow">
            <div><b>${esc(item.name)}</b><br><small>${esc(when)}</small></div>
            <div class="npcf-row">
              <div class="menu_button menu_button_icon" data-act="open" title="Show this profile"><i class="fa-solid fa-eye"></i><span>Open</span></div>
              <div class="menu_button menu_button_icon" data-act="form" title="Show this profile and restore the form that made it"><i class="fa-solid fa-rotate-left"></i><span>Open + form</span></div>
              <div class="menu_button" data-act="del" title="Delete"><i class="fa-solid fa-trash"></i></div>
            </div></div>`);
        row.on('click', '[data-act]', async function () {
            const act = $(this).data('act');
            if (act === 'del') {
                const rest = (await getHistory()).filter(h => h.id !== item.id);
                await libs().localforage.setItem(STORE_HISTORY, rest);
                row.remove();
                return;
            }
            draft.output = item.markdown;
            if (act === 'form' && item.form) Object.assign(draft, structuredClone(item.form));
            await saveDraftNow();
            if (act === 'form') fillForm();
            showOutput(draft.output);
            await popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
        });
        root.append(row);
    }
    await popup.show();
}

// ---------- save to lorebook ----------

function newEntryIn(data, mod) {
    if (typeof mod.createWorldInfoEntry === 'function') return mod.createWorldInfoEntry(null, data);
    let uid = 0;
    while (uid in data.entries) uid++;
    const base = mod.newWorldInfoEntryTemplate ? structuredClone(mod.newWorldInfoEntryTemplate) : {
        key: [], keysecondary: [], comment: '', content: '', constant: false, selective: true,
        order: 100, position: 0, disable: false, probability: 100, useProbability: true, depth: 4,
    };
    const entry = { uid, ...base };
    data.entries[uid] = entry;
    return entry;
}

async function openSaveDialog() {
    const c = ctx();
    const s = settings();
    const md = String(draft.output ?? '').trim();
    if (!md) return toastr.info('Generate a profile first.');
    if (gen.running) return toastr.info('Wait for generation to finish.');
    const books = c.getWorldInfoNames();
    if (!books.length) return toastr.warning('There are no lorebooks yet. Create one in World Info first.');

    const title = extractTitle(md) || String(draft.values.name ?? '').trim() || 'New NPC';
    const firstName = title.split(/\s+/)[0];
    const keys = splitKeys([title, firstName.length > 2 && firstName !== title ? firstName : '', draft.values.alias].join(','));
    const sel = selectedBooks();
    const defaultBook = books.includes(s.lastBook) ? s.lastBook : (sel[0] ?? books[0]);
    const hasInvented = !!findSection(md, ['invented details']);

    // Tied entries that exist in a lorebook, fresh from disk.
    const tied = [];
    const seen = new Set();
    for (const t of draft.ties) {
        const e = resolveTie(t.who);
        if (!e || seen.has(`${e.book}::${e.uid}`)) continue;
        seen.add(`${e.book}::${e.uid}`);
        const fresh = (await c.loadWorldInfo(e.book))?.entries?.[e.uid];
        if (!fresh) continue;
        const body = sectionBody(fresh.content);
        tied.push({
            book: e.book, uid: e.uid, title: entryTitle(fresh), body,
            already: body !== null && body.toLowerCase().includes(title.toLowerCase()),
        });
    }

    const root = $(`<div class="npcf-viewer npcf-savebox">
        <h3>Save to lorebook</h3>
        <div class="npcf-grid">
          <div class="npcf-field"><label>Lorebook</label><select class="text_pole npcf-s-book">${books.map(b =>
              `<option value="${esc(b)}"${b === defaultBook ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
          <div class="npcf-field"><label>Entry title</label><input type="text" class="text_pole npcf-s-title" value="${esc(title)}"></div>
          <div class="npcf-field npcf-wide"><label>Keywords (comma-separated)</label><input type="text" class="text_pole npcf-s-keys" value="${esc(keys.join(', '))}"></div>
          <div class="npcf-field"><label>Trigger</label>
            <div class="npcf-seg"><label><input type="radio" name="npcf_s_trig" value="key" checked> Keywords</label>
            <label><input type="radio" name="npcf_s_trig" value="const"> Always on (constant)</label></div></div>
          ${hasInvented ? '<div class="npcf-field"><label>&nbsp;</label><label class="checkbox_label"><input type="checkbox" class="npcf-s-strip" checked> Leave out “Invented Details”</label></div>' : ''}
        </div>
        <div class="npcf-s-dupe"></div>
        ${tied.length ? `<h4>Add this character to their relationships</h4>
          <small class="npcf-hint">Lines are appended to the end of each entry's “Relationships” section; nothing else in the entry changes. Entries without that heading are skipped.</small>
          <div class="npcf-recips"></div>
          <div class="menu_button menu_button_icon npcf-s-draft"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Draft the lines</span></div>` : ''}
    </div>`);

    const recBox = root.find('.npcf-recips');
    for (const t of tied) {
        const ok = t.body !== null;
        const note = !ok ? 'No “Relationships” heading: skipped.' : t.already ? `Already mentions ${title}; unticked.` : '';
        t.row = $(`<div class="npcf-recip${ok ? '' : ' npcf-disabled'}">
            <label class="checkbox_label"><input type="checkbox"${ok && !t.already ? ' checked' : ''}${ok ? '' : ' disabled'}>
              <b>${esc(t.title)}</b> <small class="npcf-tag">${esc(t.book)}</small></label>
            ${note ? `<small class="npcf-hint">${esc(note)}</small>` : ''}
            ${ok ? `<textarea class="text_pole" rows="2" placeholder="- **${esc(title)}** — …"></textarea>` : ''}
        </div>`);
        recBox.append(t.row);
    }

    root.find('.npcf-s-draft').on('click', async function () {
        const btn = $(this);
        const targets = tied.filter(t => t.body !== null && t.row.find('input').prop('checked'));
        if (!targets.length) return toastr.info('Tick at least one character first.');
        if (gen.running) return;
        btn.addClass('disabled').find('span').text('Drafting…');
        gen.running = true;
        try {
            const user = [
                '<new_character>', stripInvented(normalizeProfile(md, title)), '</new_character>',
                ...targets.map(t => `<existing_character title="${attrText(t.title)}">\nCurrent Relationships section:\n${t.body || '(empty)'}\n</existing_character>`),
            ].join('\n');
            const { text } = await runModel(s.reciprocalPrompt, user, 600);
            const map = parseReciprocal(cleanOutput(text), targets.map(t => t.title));
            let filled = 0;
            for (const t of targets) {
                const line = map.get(t.title);
                if (line) { t.row.find('textarea').val(line); filled++; }
            }
            if (!filled) toastr.warning('Could not read the model\'s reply. Write the lines yourself or try again.');
        } catch (err) {
            console.error(LOG, err);
            toastr.error(err?.message || String(err), 'NPC Forge');
        } finally {
            gen.running = false;
            gen.stop = null;
            btn.removeClass('disabled').find('span').text('Draft the lines');
        }
    });

    const checkDupe = async () => {
        const book = String(root.find('.npcf-s-book').val());
        const t = String(root.find('.npcf-s-title').val()).trim().toLowerCase();
        const data = await c.loadWorldInfo(book);
        const dupe = Object.values(data?.entries ?? {}).find(e => entryTitle(e).toLowerCase() === t);
        root.find('.npcf-s-dupe').html(dupe ? `
            <div class="npcf-warn">An entry titled “${esc(entryTitle(dupe))}” already exists in this lorebook.
              <div class="npcf-seg"><label><input type="radio" name="npcf_s_dupe" value="new" checked> Add a new entry beside it</label>
              <label><input type="radio" name="npcf_s_dupe" value="replace" data-uid="${dupe.uid}"> Replace that entry's text and keywords</label></div></div>` : '');
    };
    root.find('.npcf-s-book, .npcf-s-title').on('change', checkDupe);
    await checkDupe();

    const popup = new c.Popup(root, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Save', cancelButton: 'Cancel', wide: true, allowVerticalScrolling: true, leftAlign: true,
    });
    const result = await popup.show();
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return;

    const book = String(root.find('.npcf-s-book').val());
    const entryTitleText = String(root.find('.npcf-s-title').val()).trim() || title;
    const entryKeys = splitKeys(root.find('.npcf-s-keys').val());
    const constant = root.find('input[name=npcf_s_trig]:checked').val() === 'const';
    const profile = normalizeProfile(md, entryTitleText);
    const content = root.find('.npcf-s-strip').prop('checked') ? stripInvented(profile) : profile;
    const replaceUid = root.find('input[name=npcf_s_dupe]:checked').val() === 'replace'
        ? Number(root.find('input[name=npcf_s_dupe][value=replace]').data('uid')) : null;
    const recips = tied.filter(t => t.body !== null && t.row.find('input').prop('checked'))
        .map(t => ({ ...t, line: String(t.row.find('textarea').val() ?? '').trim() }))
        .filter(t => t.line);

    try {
        const mod = await getWiModule();
        const touched = new Map();
        const getData = async (name) => {
            if (!touched.has(name)) touched.set(name, structuredClone(await c.loadWorldInfo(name)));
            return touched.get(name);
        };

        const data = await getData(book);
        if (!data?.entries) throw new Error(`Could not load lorebook "${book}".`);
        let entry = replaceUid !== null ? data.entries[replaceUid] : null;
        const replaced = !!entry;
        if (!entry) entry = newEntryIn(data, mod);
        if (!entry) throw new Error('Could not create a new entry.');
        entry.comment = entryTitleText;
        entry.key = entryKeys;
        entry.content = content;
        entry.constant = constant;
        entry.disable = false;

        const updated = [];
        const skipped = [];
        for (const r of recips) {
            const d = await getData(r.book);
            const target = d?.entries?.[r.uid];
            const next = target ? appendToSection(target.content, r.line) : null;
            if (next === null) { skipped.push(r); continue; }
            target.content = next;
            updated.push(r);
        }

        const dirty = new Set([book, ...updated.map(r => r.book)]);
        for (const [name, d] of touched) {
            if (!dirty.has(name)) continue;
            await c.saveWorldInfo(name, d, true);
            c.reloadWorldInfoEditor?.(name);
        }
        s.lastBook = book;
        c.saveSettingsDebounced();
        await refreshEntries();

        let msg = `${replaced ? 'Updated' : 'Added'} “${entryTitleText}” in ${book}.`;
        if (updated.length) msg += ` Relationships updated: ${updated.map(r => r.title).join(', ')}.`;
        if (skipped.length) msg += ` Skipped: ${skipped.map(r => r.title).join(', ')}.`;
        toastr.success(msg, 'NPC Forge');
        setStatus(msg);
    } catch (err) {
        console.error(LOG, err);
        toastr.error(err?.message || String(err), 'NPC Forge: save failed');
    }
}

// ---------- settings panel ----------

function populateProfiles() {
    const c = ctx();
    const sel = $('#npcf_profile');
    if (!sel.length) return;
    const s = settings();
    const profiles = connectionManagerReady() ? c.extensionSettings.connectionManager.profiles : [];
    sel.empty().append('<option value="">Active connection (whatever is selected now)</option>');
    for (const p of profiles) sel.append(`<option value="${esc(p.id)}">${esc(p.name)}</option>`);
    if (s.profileId && !profiles.some(p => p.id === s.profileId)) {
        sel.append(`<option value="${esc(s.profileId)}">(missing profile)</option>`);
    }
    sel.val(s.profileId);
}

async function addSettingsPanel() {
    const c = ctx();
    const s = settings();
    const html = await c.renderExtensionTemplateAsync(FOLDER, 'settings', {});
    $('#extensions_settings2').append(html);

    populateProfiles();
    $('#npcf_profile').on('focus mousedown', populateProfiles).on('change', function () {
        s.profileId = String($(this).val());
        c.saveSettingsDebounced();
    });

    const numbers = { npcf_maxtokens: 'maxTokens', npcf_budget: 'contextBudget', npcf_historysize: 'historySize', npcf_chatbudget: 'chatBudget' };
    for (const [id, key] of Object.entries(numbers)) {
        $(`#${id}`).val(s[key]).on('input', function () {
            const n = Number($(this).val());
            if (Number.isFinite(n) && n >= 0) { s[key] = n; c.saveSettingsDebounced(); }
        });
    }
    $('#npcf_cardDefault').prop('checked', s.includeCardByDefault).on('input', function () {
        s.includeCardByDefault = $(this).prop('checked');
        c.saveSettingsDebounced();
    });

    const texts = {
        npcf_system: ['systemPrompt', DEFAULT_SYSTEM_PROMPT],
        npcf_full: ['fullFormat', DEFAULT_FULL_FORMAT],
        npcf_condensed: ['condensedFormat', DEFAULT_CONDENSED_FORMAT],
        npcf_recip: ['reciprocalPrompt', DEFAULT_RECIPROCAL_PROMPT],
        npcf_extract: ['extractPrompt', DEFAULT_EXTRACT_PROMPT],
        npcf_names: ['namesPrompt', DEFAULT_NAMES_PROMPT],
    };
    for (const [id, [key, def]] of Object.entries(texts)) {
        $(`#${id}`).val(s[key]).on('input', function () { s[key] = String($(this).val()); c.saveSettingsDebounced(); });
        $(`.npcf-reset[data-target="${id}"]`).on('click', async () => {
            const ok = await c.Popup.show.confirm('Restore the default text?', 'Your edits to this box will be lost.');
            if (!ok) return;
            s[key] = def;
            $(`#${id}`).val(def);
            c.saveSettingsDebounced();
        });
    }
    $('#npcf_open').on('click', openForge);
}

function addWandButton() {
    if ($('#npc_forge_wand').length) return;
    const item = $(`<div id="npc_forge_wand" class="list-group-item flex-container flexGap5" title="Open NPC Forge">
        <div class="fa-solid fa-user-plus extensionsMenuExtensionButton"></div><span>NPC Forge</span></div>`);
    item.on('click', openForge);
    $('#extensionsMenu').append(item);
}

function addSlashCommand() {
    const { SlashCommandParser, SlashCommand } = ctx();
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'npcforge',
        aliases: ['npc'],
        callback: async () => { openForge(); return ''; },
        returns: 'nothing',
        helpString: '<div>Opens NPC Forge, the NPC profile builder.</div>',
    }));
}

// ---------- hooks ----------

export async function onActivate() {
    settings();
    saveDraftSoon = libs().lodash.debounce(saveDraftNow, 400);
    await loadDraft();
    await addSettingsPanel();
    addWandButton();
    addSlashCommand();
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.CHAT_CHANGED, async () => {
        if (!ui) return;
        activeBooks = await findActiveBooks();
        renderBooks();
        await refreshEntries();
    });
    console.debug(LOG, 'ready', FOLDER);
}

export async function onDisable() {
    $('#npc_forge_wand').remove();
}
