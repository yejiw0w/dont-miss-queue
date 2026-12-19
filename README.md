# Don't Miss Queue

A browser extension for [FACEIT](https://www.faceit.com) that puts you back in
the queue the moment a match is dodged.

![The note in the match room and the toolbar popup](store-assets/screenshot-1280x800.png)

When a player doesn't connect and a match is cancelled, everyone in it has to
press the queue button again by hand. If you're slow, players who were already
searching can fill the next lobby before you rejoin. Don't Miss Queue presses
FACEIT's own requeue button for you as soon as it appears.

## Features

- **Automatic requeue.** If the match you are connecting to is cancelled, the
  extension presses Play on FACEIT's requeue card. It does this once per
  match, and only for a match it saw counting down in that tab, so opening an
  old cancelled room never puts you in a queue.
- **Skip this match.** Want the dodge? A button under the "Time to connect"
  timer leaves that one match alone. Undo takes it back, and the next match is
  covered again either way.
- **Party skips.** In a party, one member's skip reaches every member who has
  the extension, so nobody's browser requeues the party by accident.
- **As much or as little as you like.** The note in the match room can be shown
  in full, as a single small button, or not at all.
- **One switch.** The toolbar popup turns the extension on or off, and the
  toolbar icon turns grey while it is off.

## Install

**Chrome:** get it from the
[Chrome Web Store](https://chromewebstore.google.com/detail/dont-miss-queue/glnbfblojcmjokdghbciochnilgihock).

**From source:** download this repository, open `chrome://extensions`, turn on
Developer mode, choose **Load unpacked** and pick the `extension` folder. There
is no build step.

The manifest also carries what Firefox (142 or later) needs, but the extension
has not been released for Firefox yet.

## How it works

The extension runs only on faceit.com. In a match room it watches for the
"Time to connect" countdown. If that room then turns into FACEIT's "Priority
Requeue" card, it presses the card's Play button as soon as FACEIT enables it.
The press is the same one you would make yourself, without the delay.

It asks for one permission, storage, which it uses to remember your settings
and the match you chose to skip.

### Party skips and the relay

FACEIT queues a whole party when any one member presses Play, so a skip only
works if every member's browser holds back. Two browsers can't talk to each
other directly, so the skip travels through a small relay, a Cloudflare Worker
whose code is in [`relay/`](relay).

- What the relay receives is a code worked out in your browser from the match
  and your party (SHA-256). Every member of the party arrives at the same
  code, and it can't be turned back into the match, the party or a player.
- The relay keeps the time of the last skip for that code for 15 minutes, then
  deletes it. It has no accounts and writes no logs.
- Only a skip is passed on. Undo stays in your own browser, so nothing that
  arrives from outside can ever put you in a queue.
- Playing alone, the extension never contacts the relay.
- If the relay can't be reached, the extension waits at most one second after
  a dodge and then requeues you as usual.

## Privacy

Don't Miss Queue has no accounts, no analytics and no advertising. Your
settings stay in your browser. The only thing that ever leaves it is the party
code described above, and only while you are in a match room as part of a
party of two or more. The full policy is in
[`privacy-policy.md`](privacy-policy.md).

## Good to know

- Keep the match room open in a browser tab. The extension can't act on a
  closed tab or in the FACEIT desktop app.
- A party skip reaches only the members who have the extension. A member
  without it can still queue the party by hand.
- FACEIT only lets you queue while its anti-cheat is running, and that is as
  true for the extension's press as for your own.
- The skip button also shows while you watch someone else's match room during
  its countdown. Nothing is pressed there, because FACEIT only offers the
  requeue to the match's own players.
- FACEIT can change its site at any time. If the extension stops working after
  a FACEIT update, that is the likely reason.

## Development

The extension is plain JavaScript with no dependencies. The tests need Node 23
or later, Python 3 and Google Chrome on macOS:

```
sh checks/run-all.sh
```

They run the extension's real files against a stand-in for FACEIT, in a fake
browser and in real Chrome windows. FACEIT itself is never contacted.

## Credits

- Thanks to my friend RetroDonkey for the idea. He missed one-too-many queues.
- The popup is set in [Cooper\*](https://github.com/indestructibletype/Cooper)
  by Indestructible Type and Courier Prime Sans by
  [Quote-Unquote Apps](http://quoteunquoteapps.com), both under the SIL Open
  Font License. Their licences are in `extension/fonts/`.

Don't Miss Queue is not affiliated with or endorsed by FACEIT.
