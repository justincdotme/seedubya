# Changelog

## [1.0.1] - 2026-12-03

### Fixed
- Words no longer run together on message cards, the reply strip and live room cards. Each word break shows a `/` in the code row, a space in the text row and a tick on the tape.

## [1.0.0] - 2026-12-02

### Added
- Mailbox messages: write to a member in TEXT or keyed CW, ending with `<SK>`. A message arrives masked as dits and dahs, plays back as Morse audio with the current character highlighted, and can be unmasked to text.
- Inbox, Sent and reply views with unread counts, read state and an OLDER control for longer histories.
- Live room: everyone connected keys to each other in real time. PREVIEW holds a transmission until `<SK>`, or with it off each dot and dash is heard as it is keyed. Saved transmissions also reach each member's inbox, and older room messages load on scroll up.
- A dropped live room connection resends the unconfirmed message when it comes back, and a message is never saved twice.
- Keying with an on-screen key or a keyboard binding, a decoder with automatic speed adjustment, and a calibration wizard.
- Playback with adjustable WPM and Farnsworth spacing, tone and sidetone settings, a glyph counter, and a Morse reference sheet.
- Per-device settings and device nicknames, so a member on a phone and a laptop shows up as two devices.
- Members: admins listed in `ADMIN_EMAILS` invite people by email, each member picks a unique callsign, and admins can remove members.
- Local development with a stand-in for Cloudflare Access, LAN testing, and a mock build for visual QA.
- An illustrated user guide in `docs/manual/`, with a PDF.

### Security
- Cloudflare Access login, with the token verified on every request and WebSocket upgrade, an Origin check on writes, and the app's own member list as the final gate.
- All six settings are validated, and any missing or malformed value refuses every request.
- Per-person limits on live room traffic and saved messages, a cap of 1,000 saved messages a day, and a page-side guard against runaway API calls keep a client bug within the Workers Free plan.
- npm installs wait 72 hours after a release and run no install scripts, and `ws` is lifted past a reported denial-of-service bug.
