# hubid — Teams channel for Claude Code

Bridges your local Claude Code session(s) to a Microsoft Teams bot hosted on
the AI platform. Once installed and configured, a Teams message — a 1:1 DM or a
group chat — sent to the platform's bot and routed to the `proxy_agent` binding
for your user shows up as a `<channel>` notification in your Claude Code
transcript. You answer with the `reply` tool; the platform forwards the text
back to the same Teams conversation.

**Outbound tools.** Simple requests are answered with a single `reply`. For
multi-stage work you can send interim updates with `say` (an out-of-turn
message — a plan, then a mid-report) and close the turn with one `reply`. When
you ask the user something that needs an answer, `schedule_reminder` books a
durable nudge (delivered by the platform even if the session ends;
auto-cancelled when the user next replies), and `cancel_reminder` clears one.
The `/hubid:answering` skill guides when to use one vs. many messages and when
to remind. All of this plugin's tools are auto-approved, so they never prompt
the Teams user for permission.

**Multiple sessions, one bot.** Each Claude Code session is identified by a
per-process instance key (`TEAMS_INSTANCE`). The same bot can sit in several
Teams groups and route each group to a *different* session: launch each session
with its own `TEAMS_INSTANCE` and run `/agent proxy[<key>]` in the group that
should reach it. A session with no `TEAMS_INSTANCE` (and a group with no
`proxy[<key>]` suffix) uses the `default` instance, so single-session setups need
no extra configuration. See **Run** below and use `/hubid:status` to debug.

This plugin is the Teams sibling of
[`telegram@claude-plugins-official`](https://github.com/anthropics/claude-plugins-official/tree/main/external_plugins/telegram).
Same MCP-over-stdio contract, same `~/.claude/channels/<plugin>/` state
convention — but inbound comes from the platform's SSE endpoint
(`/v1/proxy/stream`) instead of polling a chat service directly, because
the Teams Bot Framework can't be reached from a laptop behind NAT.

## Install

This plugin is distributed via the marketplace at the root of this
repo. The marketplace manifest lives at
[`../.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json).

From any directory:

```bash
claude
/plugin marketplace add js-skills /absolute/path/to/this/repo
/plugin install hubid@js-skills
exit
```

`js-skills` is the marketplace's `name` field. Once the repo is
pushed to a git host you can swap the path for the git URL — Claude Code
will resolve `teams/` from the checkout. HTTP tarball sources
aren't supported by Claude Code's marketplace schema, so the AI platform
does not host the manifest itself.

## Configure

In Claude Code:

```bash
claude
/hubid:configure
```

The skill prompts for `SERVER_URL` and `API_KEY` and writes them to
`~/.claude/channels/hubid/.env` (mode `0o600`).

You'll need an `ak_…` API key created in the AI platform UI under
**Account → API keys**, scoped to **Proxy (Claude Code)** (`proxy_agent`).
Also make sure an admin has created a gateway binding for your Teams DM,
or that you've linked your Teams identity with `/link <code>` so a
personal binding auto-creates on first DM.

## Run

```bash
claude --dangerously-skip-permissions \
       --channels plugin:hubid@js-skills
```

`--channels plugin:hubid@js-skills` keeps the channel attached to
this Claude Code session. Without that flag the MCP server is still
spawned but Claude Code won't subscribe to its `<channel>` notifications.

### Multiple sessions

To run more than one session for the same user (e.g. one bot serving several
Teams groups), give each session a distinct instance key via the
`TEAMS_INSTANCE` environment variable, then bind the matching Teams group to it:

```bash
# laptop session
TEAMS_INSTANCE=laptop claude --channels plugin:hubid@js-skills
#   in the Teams group that should reach it:  /agent proxy[laptop]

# server session — same repo, different terminal/host
TEAMS_INSTANCE=server claude --channels plugin:hubid@js-skills
#   /agent proxy[server]
```

`TEAMS_INSTANCE` is read per process (it's inherited from the `claude` launch),
so sessions never collide over the shared env file. Each instance keeps its own
PID file (`bot.<instance>.pid`), so concurrent same-repo sessions coexist instead
of terminating one another. If two sessions share an instance, **newest wins** —
the most recent subscriber takes over. Run `/hubid:status` in a session to see
its resolved instance and whether it's the active subscriber.

## How it works

```
Teams ──▶ AI platform (gateway) ──▶ proxy_agent ──▶ ProxyHub
                                                       │ SSE
                                                       ▼
                                       this plugin (MCP stdio)
                                                       │ MCP notification
                                                       ▼
                                                  Claude Code
                                                       │ reply tool
                                                       ▼
                                       this plugin ── POST ──▶ AI platform ──▶ Teams
```

Each turn arrives with the speaker attached, both as tag attributes and as a
text prefix:

```
<channel source="hubid" turn_id="9f2c…" user="Alice" user_id="c4cb…" chat_type="groupChat">
Alice: hello
</channel>
```

`chat_type` is `personal`, `groupChat` or `channel`. The platform sets these
values (the plugin passes the turn's `meta` through unchanged), so Claude can
tell who is speaking when several people share one group chat.

## Env file

`~/.claude/channels/hubid/.env` (mode `0o600`):

```
SERVER_URL=https://your-platform-host
API_KEY=ak_xxx
# optional: fallback instance when TEAMS_INSTANCE isn't exported
# INSTANCE=default
```

Do not commit this file. The plugin refuses to start without both
`SERVER_URL` and `API_KEY`. These creds are shared across all of the user's
sessions; the per-session identity comes from the `TEAMS_INSTANCE` env var
(env var → `.env` `INSTANCE` → `default`), not from this file.

## Debug

Run `/hubid:status` inside a session to see which instance it resolved to (and
where that came from), whether the platform sees it as the active subscriber, and
hints when a group isn't reaching the session or a same-instance session bumped it.

## What's not in V1

- No `edit_message`, `react`, or `download_attachment` tools — those need
  matching platform-side endpoints. Deferred.
- No in-plugin allowlist / pairing. The platform's binding-level scoping
  (which conversations reach a session, refined by the
  `TEAMS_INSTANCE` ↔ `/agent proxy[<key>]` pairing) is the source of truth.
- No per-session credentials. `SERVER_URL` / `API_KEY` are shared per user;
  sessions are distinguished only by instance, not by separate keys.

## Renamed from `teams`

This plugin was published as `teams@js-skills`; that entry stays in the
marketplace, frozen, so sessions launched with `plugin:teams@js-skills` keep
working. Move a session by installing `hubid@js-skills` and launching with
`plugin:hubid@js-skills`. Enable only one of the two in a session: both enabled means two
channel servers for the same instance, each bumping the other off. Its config is read from `~/.claude/channels/hubid/`, or
from `~/.claude/channels/teams/` while there is no `hubid/` folder, so an existing
`.env` keeps working. The env variables keep their names (`TEAMS_INSTANCE`,
`TEAMS_AUTO_ALLOW`). Tool names are now `mcp__plugin_hubid_hubid__*` and the tag is
`<channel source="hubid">`: update any allowlist or `--settings` that names
`teams@js-skills` (for example a child `claude -p` that disables the channel needs
`{"enabledPlugins": {"hubid@js-skills": false, "teams@js-skills": false}}`).

## Signed sender identity (hubid)

The hub signs each turn it forwards (meta `hubid`, Ed25519; hub side
`src/backend/proxy/hubid.py`, key `HUBID_SIGNING_KEY`). Put the matching public
key(s) in `~/.claude/channels/hubid/.env`:

    HUBID_PUBLIC_KEYS=k1:<base64 raw 32-byte public key>[,k2:<key>]

The plugin verifies signature, session (`TEAMS_INSTANCE`), turn id, a 120 s time
window, nonce (no replay) and the body hash. Only then does the `<channel>` tag get
`verified="1"`, `verified_sender` (the sender's name) and `verified_hub_user` (the
hub user id); otherwise `hubid_status` says why (`missing`, `bad_signature`,
`expired`, `replay`, …). Any `hubid*` / `verified*` meta the turn itself carried is
dropped. No key configured: nothing is verified and the tag is as before. The hub
never signs a turn relayed for someone else (another bot, an assistant), so those
arrive unverified. A resent turn or one older than 120 s also arrives unverified.
Rotation: add the new key next to the old one, switch the hub, then drop the old one.
Test: `bun test hubid.test.ts`.
