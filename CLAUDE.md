# Claude Code — Project Rules

## Git Commits

- **Never add Claude as co-author.** Do not append `Co-Authored-By: Claude` or any AI attribution line to commit messages. Commits must appear as authored solely by the user.
- **Write specific, clear commit messages.** The subject line (first line) must summarize exactly what changed and why in plain language — no vague descriptions like "fix bug" or "update code". Include a body when the change is non-trivial: describe what changed, why it was necessary, and any side-effects or follow-up work.
- **Do not commit automatically.** Only create commits when the user explicitly asks for a commit. Confirm the staged files and message with the user before running `git commit`.

## Credential Safety

- Never commit any file containing real credentials, API keys, tokens, or private keys.
- Files listed in `.gitignore` (e.g. `apple-signin-setup/config.json`, `scripts/.chrome-store-env`) must remain untracked.
- The `dist/` folder is build output — do not commit it.
