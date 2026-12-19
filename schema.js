// NPC Forge: the form definition and default prompt text.
// The form is built from FORM_SCHEMA, so a future "setting presets" feature can swap
// or extend it (custom sections and fields) without touching the rendering code.

const ALIGNMENTS = ['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'True Neutral',
    'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil'];
const MBTI = ['INTJ', 'INTP', 'ENTJ', 'ENTP', 'INFJ', 'INFP', 'ENFJ', 'ENFP',
    'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ', 'ISTP', 'ISFP', 'ESTP', 'ESFP'];

/**
 * Field types: text, textarea, select (options: string[]), ties (relationship rows).
 * `label` is shown in the form; `prompt` is the label used in the request to the model.
 * `wide: true` spans the full row. `extract: false` keeps a field out of "Fill from chat".
 */
export const FORM_SCHEMA = [
    {
        id: 'identity', title: 'Identity', fields: [
            { id: 'name', label: 'Name', type: 'text', placeholder: 'auto' },
            { id: 'alias', label: 'Alias / callsign', type: 'text', placeholder: 'auto or none' },
            { id: 'gender', label: 'Gender', type: 'text', placeholder: 'auto' },
            { id: 'age', label: 'Age', type: 'text', placeholder: 'auto' },
            { id: 'origin', label: 'From', type: 'text', placeholder: 'place of origin' },
            { id: 'based', label: 'Based now', type: 'text', placeholder: 'current location' },
            { id: 'ancestry', label: 'Ethnicity / species / ancestry', type: 'text', placeholder: 'auto: fits origin' },
            { id: 'role', label: 'Role / occupation', type: 'text', placeholder: 'e.g. dockmaster, junior detective' },
            { id: 'affiliation', label: 'Affiliation / faction', type: 'text', placeholder: 'groups, employers, allegiances', wide: true },
        ],
    },
    {
        id: 'appearance', title: 'Appearance', fields: [
            { id: 'apparentAge', label: 'Apparent age', type: 'text', placeholder: 'if different from true age' },
            { id: 'height', label: 'Height', type: 'text', placeholder: 'e.g. 5\'9" / 175 cm' },
            { id: 'build', label: 'Build', type: 'text', placeholder: 'body shape, how they carry themselves', wide: true },
            { id: 'hair', label: 'Hair', type: 'text', placeholder: 'color, length, style' },
            { id: 'eyes', label: 'Eyes', type: 'text', placeholder: 'color, shape' },
            { id: 'skin', label: 'Skin', type: 'text', placeholder: 'tone, complexion' },
            { id: 'cosmetics', label: 'Cosmetics', type: 'text', placeholder: 'only if applicable' },
            { id: 'style', label: 'Style', type: 'text', placeholder: 'clothing, uniforms, signature outfits', wide: true },
            { id: 'accessories', label: 'Accessories', type: 'text', placeholder: 'glasses, jewelry, gear' },
            { id: 'marks', label: 'Distinguishing marks', type: 'text', placeholder: 'scars, tattoos, anything memorable' },
            { id: 'tell', label: 'Ability tell', type: 'text', placeholder: 'what visibly changes when they use an ability, if anything', wide: true },
            { id: 'impression', label: 'Overall impression', type: 'text', placeholder: 'e.g. "retired linebacker gone soft"', wide: true },
        ],
    },
    {
        id: 'abilities', title: 'Abilities', fields: [
            { id: 'abilities', label: 'Abilities, powers or skills', type: 'textarea', placeholder: 'What they can do, how it looks and feels. Rough is fine.', wide: true },
            { id: 'standing', label: 'Power level / rank / standing', type: 'text', placeholder: 'in whatever terms the setting uses' },
            { id: 'limits', label: 'Limits / weaknesses', type: 'text', placeholder: 'auto' },
            { id: 'inspiration', label: 'Borrow from (never named in the profile)', type: 'text', extract: false, placeholder: 'characters or archetypes to draw on', wide: true },
            { id: 'hidden', label: 'Hidden or misrepresented abilities', type: 'text', placeholder: 'e.g. publicly rated low, actually far stronger', wide: true },
        ],
    },
    {
        id: 'personality', title: 'Personality', fields: [
            { id: 'archetypes', label: 'Archetypes', type: 'text', placeholder: 'e.g. The Mercenary; The Burnout', wide: true },
            { id: 'alignment', label: 'Alignment', type: 'select', options: ALIGNMENTS, extract: false },
            { id: 'mbti', label: 'MBTI', type: 'select', options: MBTI, extract: false },
            { id: 'voice', label: 'Voice & mannerisms', type: 'textarea', placeholder: 'How they talk, verbal habits, body language', wide: true },
        ],
    },
    {
        id: 'story', title: 'Story', fields: [
            { id: 'background', label: 'Background notes', type: 'textarea', wide: true },
            { id: 'goals', label: 'Goals', type: 'text', placeholder: 'auto', wide: true },
            { id: 'secrets', label: 'Secrets (narrator only)', type: 'textarea', placeholder: 'What they hide, and from whom', wide: true },
        ],
    },
    {
        id: 'ties', title: 'Relationships', fields: [
            { id: 'ties', label: 'Ties', type: 'ties' },
        ],
    },
];

const V1_SYSTEM_PROMPT = `You are a character designer for collaborative fiction. You write non-player character (NPC) profiles that will be stored as SillyTavern lorebook entries and read by another AI during roleplay.

Rules:
- The SETTING REFERENCE is canon. Never contradict it. Match its tone, technology, institutions, naming conventions and power scale.
- Use every value the user supplied exactly as given. Anything the user left out is your call, as long as it fits the setting.
- Relationships to characters in the setting reference must agree with what their entries say about them.
- "Borrow from" sources are inspiration only. Never name them or their source works in the profile.
- Write in third person, present tense. Be concrete and specific; prefer details a writer can use in a scene over adjectives.
- Output only the profile in Markdown, following the OUTPUT FORMAT headings exactly. No preamble, no closing remarks, no code fences.`;

const V1_FULL_FORMAT = `# {Full name}
*{One sentence: who they are and why they matter in this setting.}*

## Overview
- **Alias:**
- **Gender:**
- **Age:** {true age; add apparent age if different}
- **From:**
- **Based in:**
- **Ancestry:**
- **Role:**
- **Affiliation:**

## Appearance
- **Height & build:**
- **Hair:**
- **Eyes:**
- **Skin:**
- **Style:**
- **Accessories:**
- **Distinguishing marks:**
- **Ability tell:**
- **Impression:** {how they read at a glance, one sentence}

## Abilities
{1–3 paragraphs: what they can do, how it looks and feels, how strong they are by the setting's standards, and how others see it.}
- **Standing:**
- **Limits:**

## Personality
- **Archetypes:**
- **Alignment:**
- **MBTI:**

{1–2 paragraphs: temperament, values, flaws, what they want from people.}

### Voice & Mannerisms
{How they talk, with one or two short example lines of dialogue; habits and body language.}

## Background
{2–4 paragraphs of history that explain who they are now.}

## Goals
-

## Secrets
*Narrator only.*
-

## Relationships
- **{Name}** — {relationship, shared history, current status}`;

const V1_CONDENSED_FORMAT = `# {Full name}
*{One sentence: who they are and why they matter in this setting.}*

**Basics:** {gender, age, origin → based in, role, affiliation}
**Look:** {2–3 sentences}
**Abilities:** {1–3 sentences, including standing and limits}
**Personality:** {2–3 sentences, including voice and mannerisms}
**Background:** {2–4 sentences}
**Goals:** {1–2 sentences}
**Secrets:** {1–2 sentences, narrator only}

## Relationships
- **{Name}** — {one line}`;

export const DEFAULT_RECIPROCAL_PROMPT = `A new character has just been added to the setting. For each existing character listed below, write the line (or lines) to add to THEIR "Relationships" section describing their relationship to the new character, from their point of view.

Match each existing section's formatting exactly (bullet style, bold names, dashes, length). Do not repeat lines already present. Stay consistent with both profiles.

Reply with nothing but blocks in this form, one per character, using the titles exactly as given:
=== {Title} ===
{line(s) to add}`;

const V1_EXTRACT_PROMPT = `You extract details about one character from a roleplay transcript so they can be written up as an NPC profile.

Rules:
- Report only what the TRANSCRIPT states or clearly shows about the target character: narration, dialogue, descriptions, actions. Never guess, infer personality types, or invent.
- The CHARACTER CARD, if present, is background only. Use it to understand the setting (where and when this takes place, how its world works) and to interpret the transcript correctly. Do not copy facts about the target from the card unless the transcript confirms them.
- If the transcript says nothing about a field, leave that field out.
- Use the setting's own terms for places, groups and abilities.`;

const V1_NAMES_PROMPT = `List the named characters who appear in or are mentioned in the TRANSCRIPT, most prominent first. Leave out the player character. Use the CHARACTER CARD, if present, only to understand the setting.

Reply with one line per character in this form and nothing else:
Name — one-line description of who they are in the transcript`;

// ---------- v2: profiles are one <npc name="…"> block with Markdown inside ----------

export const NPC_TAG = 'npc';

const V2_SYSTEM_PROMPT = `You are a character designer for collaborative fiction. You write non-player character (NPC) profiles that will be stored as SillyTavern lorebook entries and read by another AI during roleplay, often next to other characters' entries.

Rules:
- The <setting_reference> is canon. Never contradict it. Match its tone, technology, institutions, naming conventions and power scale. Each <entry> or <npc> block in it describes its own subject only: never move a detail from one block to another character.
- Use every value in the <request> exactly as given. Anything the user left out is your call, as long as it fits the setting.
- Relationships to characters in the setting reference must agree with what their entries say about them.
- "Borrow from" sources are inspiration only. Never name them or their source works in the profile.
- Write in third person, present tense. Start each prose paragraph with the character's first name rather than a pronoun, so every detail stays attached to them. Be concrete and specific; prefer details a writer can use in a scene over adjectives.
- Reply with exactly one <npc name="Full Name"> … </npc> block laid out as in <output_format>, with Markdown inside it. Nothing before the opening tag. No code fences.`;

export const DEFAULT_SYSTEM_PROMPT = `You are a character designer for collaborative fiction. You write non-player character (NPC) profiles that will be stored as SillyTavern lorebook entries and read by another AI during roleplay, often next to other characters' entries.

Rules:
- The <setting_reference> is canon. Never contradict it. Match its tone, technology, institutions, naming conventions and power scale. Each <entry>, <npc> or <lore> block in it describes its own subject only: never move a detail from one block to another character.
- Use every value in the <request> exactly as given. Anything the user left out is your call, as long as it fits the setting.
- Relationships to characters in the setting reference must agree with what their entries say about them.
- "Borrow from" sources are inspiration only. Never name them or their source works in the profile.
- Write in third person, present tense. Start each prose paragraph with the character's first name rather than a pronoun, so every detail stays attached to them. Be concrete and specific; prefer details a writer can use in a scene over adjectives.
- Reply with exactly one <npc name="Full Name"> … </npc> block laid out as in <output_format>, with Markdown inside it. Nothing before the opening tag. No code fences.`;

export const DEFAULT_FULL_FORMAT = `<npc name="{Full name}">
*{One sentence: who they are and why they matter in this setting.}*
## Overview
- **Alias:** 
- **Gender:** 
- **Age:** {true age; add apparent age if different}
- **From:** 
- **Based in:** 
- **Ancestry:** 
- **Role:** 
- **Affiliation:** 
## Appearance
- **Height & build:** 
- **Hair:** 
- **Eyes:** 
- **Skin:** 
- **Style:** 
- **Accessories:** 
- **Distinguishing marks:** 
- **Ability tell:** 
- **Impression:** {how they read at a glance, one sentence}
## Abilities
{1–3 paragraphs: what they can do, how it looks and feels, how strong they are by the setting's standards, and how others see it.}
- **Standing:** 
- **Limits:** 
## Personality
{1–2 paragraphs: temperament, values, flaws, what they want from people.}
- **Archetypes:** 
- **Alignment:** 
- **MBTI:** 
### Voice & Mannerisms
{How they talk, with one or two short example lines of dialogue; habits and body language.}
## Background
{2–4 paragraphs of history that explain who they are now.}
## Goals
- 
## Secrets
*Narrator only.*
- 
## Relationships
- **{First name} → {Other character}:** {relationship, shared history, current status}
</npc>`;

export const DEFAULT_CONDENSED_FORMAT = `<npc name="{Full name}">
*{One sentence: who they are and why they matter in this setting.}*
- **Basics:** {gender, age, origin → based in, role, affiliation}
- **Look:** {2–3 sentences}
- **Abilities:** {1–3 sentences, including standing and limits}
- **Personality:** {2–3 sentences, including voice and mannerisms}
- **Background:** {2–4 sentences}
- **Goals:** {1–2 sentences}
- **Secrets:** {1–2 sentences, narrator only}
## Relationships
- **{First name} → {Other character}:** {one line}
</npc>`;

export const DEFAULT_EXTRACT_PROMPT = `You extract details about one character from a roleplay transcript so they can be written up as an NPC profile.

Rules:
- Report only what the <transcript> states or clearly shows about the <target> character: narration, dialogue, descriptions, actions. Never guess, infer personality types, or invent.
- The <character_card>, if present, is background only. Use it to understand the setting (where and when this takes place, how its world works) and to interpret the transcript correctly. Do not copy facts about the target from the card unless the transcript confirms them.
- If the transcript says nothing about a field, leave that field out.
- Use the setting's own terms for places, groups and abilities.`;

export const DEFAULT_NAMES_PROMPT = `List the named characters who appear in or are mentioned in the <transcript>, most prominent first. Leave out the player character. Use the <character_card>, if present, only to understand the setting.

Reply with one line per character in this form and nothing else:
Name — one-line description of who they are in the transcript`;

/** Defaults shipped before v2, used to upgrade settings the user never edited. */
export const LEGACY_DEFAULTS = {
    systemPrompt: [V1_SYSTEM_PROMPT, V2_SYSTEM_PROMPT],
    fullFormat: [V1_FULL_FORMAT],
    condensedFormat: [V1_CONDENSED_FORMAT],
    extractPrompt: [V1_EXTRACT_PROMPT],
    namesPrompt: [V1_NAMES_PROMPT],
};
