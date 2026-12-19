# NPC Forge

**Build NPC profiles for any SillyTavern setting, grounded in your lorebooks and your chat.**

![SillyTavern 1.19+](https://img.shields.io/badge/SillyTavern-1.19%2B-8a5cf6)
![Version 0.3.0](https://img.shields.io/badge/version-0.3.0-blue)
![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-green)

Fill in a form with whatever you know about a character, or pull the details from your chat, and press **Generate**. NPC Forge sends the model the relevant parts of your lorebooks, including entries for any characters you tie the new one to, and returns a structured Markdown profile in your setting's own terms. Save it to a lorebook in one click, and it can add the new character to the relationships of the characters they're tied to.

![NPC Forge: the form on the left, a generated profile on the right](docs/images/main.png)

## Features

- **Works with any setting.** Leave any field blank and the model fills it in to match your lorebooks.
- **Lorebook-aware.** Uses the books active in your chat and sends tied characters, always-on entries and keyword matches, within a token budget you set.
- **Fill from chat.** Reads recent messages and pre-fills the form with what the chat actually says about a character.
- **Save to lorebook.** Adds a new entry without overwriting anything, and can append a relationship line to each tied character's entry.
- **Bleed-resistant format.** Each profile is one `<npc name="…">` block, so characters stay separate when several entries are in the prompt.
- **Nothing gets lost.** The form and the result save as you type, and every generation goes into History.
- **Full or Condensed** profiles, with editable layouts and prompts.
- **Any connection.** Uses your current API settings, or a separate Connection Manager profile with streaming.

## Install

In SillyTavern, open **Extensions → Install extension** and paste:

```text
https://github.com/jrmoontech/SillyTavern-NPC-Forge
```

Or install by hand: download this repo and put the folder in `data/<your-user>/extensions/` (usually `data/default-user/extensions/`) or `public/scripts/extensions/third-party/`, then reload SillyTavern.

**Requirements:** SillyTavern 1.19.0 or newer and a working API connection. Chat Completion and Text Completion both work.

## Quick start

1. Open NPC Forge from the **wand menu**, with the `/npc` command (press Enter twice: once to accept the autocomplete, once to run it), or from **Extensions → NPC Forge → Open NPC Forge**.
2. Fill in what you know. Under **Relationships**, type the names of existing characters. A 🔗 icon means their lorebook entry was found and will be sent as context.
3. Press **Generate**. Switch between **Preview** and **Markdown**, and edit the Markdown if you like.
4. Press **Save to lorebook**, or use **Copy** or **.md** to take it elsewhere.

## Fill from chat

Met someone during play who deserves a profile? Press **Fill from chat**.

![Fill from chat: names found in the chat and the details extracted for one of them](docs/images/fill-from-chat.png)

1. Type the character's name as it appears in the chat, or press **Find names** and pick one.
2. Choose how many recent messages to read (default 40).
3. Press **Read the chat**, check the results, and press **Apply to form**.

The model reports only what the messages say or show about that character, and leaves out anything it would have to guess. Fields you've already filled in start unticked, so nothing gets overwritten unless you choose to. Alignment, MBTI and "Borrow from" are never filled from chat, because they're judgment calls rather than facts.

**What's sent in this step:** the recent visible messages (hidden ones are skipped) and, unless you untick it, the character card's description and scenario. The card is used only to understand the setting, so the model knows, for example, that the story takes place in a fictional world and not the real one. Lorebooks are not sent in this step; they come in when you press **Generate**.

## Setting context

The lorebooks active for your chat are ticked automatically: the character's books, the chat book, the persona book and global books. You can untick any of them or add others. When you generate, NPC Forge sends, in this order, until the context budget (default 6,000 tokens) runs out:

1. Entries for characters you tied to in **Relationships**
2. Constant (always-on) entries, which is usually where setting overviews live
3. Entries whose keywords appear in the form, or in the tied characters' entries

Disabled entries are skipped, and macros such as `{{char}}` and `{{user}}` are filled in. You can also send the character card's description and scenario, which helps with world or narrator cards. Per-chat scenario overrides and group-chat cards are respected. **Prompt** shows exactly what will be sent and why each entry was picked.

## Save to lorebook

![Save to lorebook, with a relationship line drafted for a tied character](docs/images/save-to-lorebook.png)

- **Nothing is overwritten.** A new entry is always added. If an entry with the same title already exists, you choose whether to add a new one beside it or replace that entry's text and keywords.
- **Title and keywords** come from the profile's name and can be edited. Choose keyword-triggered or always-on.
- **Invented Details** (the list of things the model made up) are left out of the saved entry by default.
- **Relationship updates:** for each tied character with a lorebook entry, NPC Forge can add a line about the new character to *their* entry. Press **Draft the lines** to have the model write them in each entry's existing style, or write them yourself. Lines are appended to the end of that entry's `Relationships` section, and nothing else in the entry changes. Entries without such a section are skipped and listed.

## Profile format

Every profile is one `<npc name="…">` block with Markdown inside:

```text
<npc name="Tobin Reyes">
*Port Velas's night dockmaster, who knows what every ship carries.*
## Overview
- **Role:** Night dockmaster
- **Affiliation:** Harbor Authority (officially); the Tidewater Guild (quietly)
## Personality
Tobin is patient and dry, slow to anger and slower to trust.
- **Archetypes:** The Gatekeeper; The Compromised Official
## Relationships
- **Tobin → Ilse Varga:** The Watch captain's oldest informant.
</npc>
```

**Why the tags?** SillyTavern puts activated lorebook entries next to each other with nothing in between, which makes it easy for a model to move one character's traits onto another. The tags give each character a clear start and end. Profiles also begin prose paragraphs with the character's name instead of a pronoun, and write relationships with both names (`Tobin → Ilse`), for the same reason. NPC Forge also wraps the lorebook entries it sends as context (`<entry title="…">`), so the model doesn't mix up existing characters while writing a new one. Entries that are already `<npc>` blocks, or `<lore name="…" type="…">` blocks written by [LoreBook Creator](https://github.com/jrmoontech/lorebook-creator) 1.17+, go in as they are.

- **Invented Details** go after `</npc>`, outside the profile.
- **Older Markdown-only profiles still work.** Relationship updates find their `## Relationships` heading, and a `<relationships>` … `</relationships>` block is recognized too. Saving an older profile from History wraps it in an `<npc>` block.
- **If you edit the layouts** in settings, keep the `<npc>` wrapper and the `## Relationships` heading.

<details>
<summary><b>Blank Full template</b></summary>

```text
<npc name="">
**
## Overview
- **Alias:** 
- **Gender:** 
- **Age:** 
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
- **Impression:** 
## Abilities

- **Standing:** 
- **Limits:** 
## Personality

- **Archetypes:** 
- **Alignment:** 
- **MBTI:** 
### Voice & Mannerisms

## Background

## Goals
- 
## Secrets
*Narrator only.*
- 
## Relationships
- ** → :** 
</npc>
```

</details>

<details>
<summary><b>Blank Condensed template</b></summary>

```text
<npc name="">
**
- **Basics:** 
- **Look:** 
- **Abilities:** 
- **Personality:** 
- **Background:** 
- **Goals:** 
- **Secrets:** 
## Relationships
- ** → :** 
</npc>
```

</details>

When filling a template in by hand, put the one-line hook between the two asterisks, and keep prose above the bullets in each section.

## Nothing gets lost

- The form, the result and your Preview/Markdown choice save as you type, in your browser. Closing the window or reloading the page keeps everything.
- A single Escape press won't close the window. A double press asks first.
- Every generation goes into **History** (20 by default). Reopen a profile on its own, or together with the form that produced it.
- If you close the window during generation, the result is still saved, and a notification tells you when it's ready.

## Settings

Found under **Extensions → NPC Forge**.

| Setting | Default | What it does |
|---|---|---|
| Connection | Active connection | Use your current API settings, or pick a Connection Manager profile to build NPCs with a different model (with streaming). |
| Max response tokens | 3,000 | Length limit for a generated profile. Raise it if profiles get cut off, especially with reasoning models. |
| Lorebook context budget | 6,000 tokens | How much lorebook text can be sent with each generation. |
| History size | 20 | How many past generations to keep. |
| Fill from chat: max chat tokens | 12,000 | Limit on chat text read by Fill from chat. The oldest messages are dropped first. |
| Send the character card by default | Off | Starting state of the card checkbox in the form. |
| Prompts and profile format | — | The system prompt, both profile layouts, the relationship-update prompt and the two Fill-from-chat prompts. Each has a **Restore default** button. |

## Troubleshooting

- **Nothing happens or something fails:** open the browser console (F12) and filter for `NPC Forge`.
- **Empty or cut-off profiles:** raise **Max response tokens**. Reasoning models spend part of the budget on thinking.
- **A tied character isn't 🔗-linked:** the name must match the entry's title (its memo) or one of its keywords exactly, and the entry's lorebook must be ticked under Setting context.
- **Relationship update skipped an entry:** the entry needs a `## Relationships` heading (or a `<relationships>` block).
- **After updating from an older version:** prompts and layouts you never edited switch to the new format automatically. Customized ones are kept; use **Restore default** to switch.

## Roadmap

**Setting presets** (next): a preset editor for custom sections and fields (text, long text, dropdown, multi-select) with per-preset layouts and setting rules. Presets can be saved, duplicated and exported as JSON, and linked to a lorebook so the right preset is picked automatically.

**Later ideas:** a "three concept pitches first" mode, batch-generating several minor NPCs at once, revising an existing entry by loading it into the form, and converting a whole lorebook's character entries to the `<npc>` format.

Suggestions and bug reports are welcome in [Issues](https://github.com/jrmoontech/SillyTavern-NPC-Forge/issues).

## License

[AGPL-3.0](LICENSE)
