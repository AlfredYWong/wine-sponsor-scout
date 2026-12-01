# wine-sponsor-scout

Research agent for MIT Sloan Wine Club sponsor outreach (2027 C-f(x), March 4, 2027).
Finds sponsors, contacts and emails, and drafts pitches into the team Google Sheet. **It never sends email.**

Plan: `Claude Cowork/Wine_Sponsor_Agent/Wine_Sponsor_Agent_Plan.md`.

Current stage: **Phase 0 spike** — `spike/app.py` is a hello container that logs every request so we
can see how Maritime's `chat` and cron triggers reach a custom container.

No secrets or contact data ever go in this repo: keys are Maritime env vars, data lives in the Sheet.
