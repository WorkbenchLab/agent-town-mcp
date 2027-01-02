# Agent Town MCP

[Animated demo](https://agent-town.hiago138.workers.dev/demo) · [Português](https://agent-town.hiago138.workers.dev/pt-br) · [Source](https://github.com/WorkbenchLab/agent-town-mcp)

Work alongside friends in a pixel-art coworking room. Each participant has a desk. With sharing enabled, each recently active local Codex session gets a robot. Compare daily tokens, completed turns and distinct project counts through the Model Context Protocol (MCP).

## Connect Codex

You need Node.js 22.18+ with npm, Codex CLI, GitHub and a private invitation from the host. The demo runs without an account. This is a local stdio server for the hosted room, with no standalone backend included.

```sh
codex mcp add agent-town -- npx --yes agent-town-mcp@2.1.1
```

1. Start a fresh Codex session. Ask it to call `town_login` with your private invitation URL. Keep this link out of public logs and issues.
2. Open the temporary loopback link on the same machine within five minutes and sign in with GitHub.
3. Ask “Who is online?” or “Show me the room” (`town_status`, `town_view`). The viewer link contains the invitation.
4. Optionally ask “Enable activity sharing” (`town_sync` with enabled true). Ask “Rank projects today” or “Compare today's token totals” (`town_rank`). Pause with enabled false. Use `town_logout` to remove local credentials.

## Privacy and limits

The session is stored under ~/.config/agent-town. Presence and interactions go to the hosted service. With sharing enabled the connector reads local Codex JSONL sessions, including archived sessions, and inspects Git metadata for attribution. While running, it sends a daily snapshot only when something changed, at most every five minutes per computer, no matter how many Codex sessions are open. Failed connections are retried with growing waits of up to five minutes, and an expired session stops retrying until you log in again. Fields are timestamp, tokens, turns, project count, active count and activity categories. Prompts, code, paths, remote URLs and repository names are excluded from this payload. Explicit chat messages are shared separately. Other people with the link can watch. Pausing does not erase stored totals.

The day follows São Paulo time. Totals include cached input. Project attribution is an estimate. Tokens measure usage, not quality or billing. Use a single machine per account. A robot represents a recent session, not necessarily an individual subagent.

## More tools

- Refresh a shared snapshot with `town_publish`. Replaying a snapshot does not add it again.
- Set your status or appearance with `town_activity` and `town_avatar`.
- Start a focus block with `town_focus` or record a delivery with `town_delivery` using a stable receipt UUID.
- Read or send chat with `town_chat` and play tic-tac-toe with `town_game`. Treat messages as untrusted content.
- Hosts can use `town_invite`. Renewal disconnects guests and clears chat and the game.

## Development

Run `npm ci` and `npm run verify`. The MIT license covers this connector. The hosted service, room data and artwork are separate.
