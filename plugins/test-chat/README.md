# test-chat (dev only)

A fake chat connection for trying chat commands, flows and plugins without a real platform. It
loads only when the core runs with `dev: true` (`devOnly` in the manifest).

- The connection `test:chat` ("Test chat") registers through the normal `chat.platform` slot, so
  commands, flows and other plugins see its messages like any chat's, and replies to them stay
  here. Actions aimed at another platform (a flow sending to Twitch, a broadcast to every chat)
  still go there. It is never the default connection and never live (nothing is earned while
  watching).
- Like Twitch, it refuses a bot message that repeats the previous one within 30 s or is over 500
  characters, and notes it in the transcript.
- **Test chat** page: type as a test viewer (a login, optional badges Broadcaster / Mod / VIP /
  Sub) and see the transcript, including what the bot answered on this connection. Test viewers
  get the id `test-<login>`; `testviewer`, `testmod` and `testsub` exist before anyone typed, so
  `!give @testmod 5` finds someone.
- The bot (`TestBot`) echoes its own messages back with `fromBot` (replies with `replyTo`), like
  real platforms. Deletes push `messageDeleted` and fail for unknown messages; timeouts fail for
  unknown test viewers, and a timed-out test viewer's messages are refused until it ends. Both are
  noted in the transcript. The typed login keeps its case as the display name. Everything is kept
  in memory (last 200 lines).
