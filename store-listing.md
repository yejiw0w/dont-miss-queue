# Chrome Web Store listing: Don't Miss Queue

Draft text for each field in the Developer Dashboard, in the order the tabs
ask for it. The text inside the grey blocks is what to paste.

This is the text for the next upload, the version with party skips and the
note sizes. The parts marked **changed** differ from the 0.2.0 listing. Don't
paste them before that version is uploaded: until then the extension sends
nothing anywhere, and the listing should keep saying so.

## Store listing tab

**Title** comes from the manifest: `Don't Miss Queue`

**Summary** comes from the manifest description (63 of 132 characters):

```
Puts you back in the FACEIT queue the moment a match is dodged.
```

**Description** (**changed**: under HOW IT WORKS the first, third and last
lines are reworded and the party line is new; one new line under GOOD TO KNOW;
a new PRIVACY paragraph; and a thank-you line at the end, which doesn't
depend on the new version and can go into the listing any time)

```
Don't Miss Queue puts you back in the FACEIT queue the moment a match is cancelled because a player didn't connect.

When a match is dodged, everyone in it has to press the queue button again by hand. If you're slow, players who were already searching can fill the next lobby before you rejoin. Don't Miss Queue presses FACEIT's own requeue button for you as soon as it appears.

HOW IT WORKS
• While players are connecting, a small "Skip this match" button sits under the "Time to connect" timer. Its arrow opens a note saying that Don't Miss Queue is on.
• If the match is cancelled, the extension presses the Play button on FACEIT's requeue card, and FACEIT puts you back in the queue.
• If you want the dodge, press "Skip this match" and this one match is left alone. Press "Undo" to turn automatic requeue back on for this match.
• In a party, "Skip this match" also skips the match for every party member who has Don't Miss Queue, so one press covers the party. "Undo" only changes it for you.
• Click the toolbar icon to switch the extension on or off, and to show the whole note, keep it small, or hide it. It is on when installed.

GOOD TO KNOW
• Keep the FACEIT match room open in a browser tab as the extension can't act on a closed tab or in the FACEIT desktop app.
• It only requeues after a match it saw counting down to connect.
• A party member without the extension isn't affected by a skip and can still queue the party by hand.

PRIVACY
Playing alone, Don't Miss Queue contacts nothing but FACEIT and collects nothing. In a party of two or more it uses a small relay service to pass "Skip this match" between party members. The relay receives a scrambled code that stands for your party in that one match, and the time of a skip, and deletes both after 15 minutes. It never receives your name, your FACEIT ID, the match or your cookies, and it keeps no logs. Your settings stay in your browser.

Thanks to my friend RetroDonkey, whose random one-line Discord message one day was the idea for an automatic requeue.

Not affiliated with or endorsed by FACEIT.
```

**Category** (suggestion): Games, or Tools if you would rather file it as a utility.

**Language**: English

**Screenshots**: at least one is required, at 1280×800 or 640×400. Good
subjects are the reminder under the "Time to connect" timer and the popup.

## Privacy tab

**Single purpose**

```
Automatically rejoin the FACEIT matchmaking queue when a match is cancelled because a player didn't connect.
```

**Justification for the storage permission** (**changed**)

```
Saves the user's settings (on or off, and how much of the in-page note to show), the ID of the one match that was skipped, and the time of the last party skip already handled, so these survive page reloads and apply in every open FACEIT tab. Nothing else is stored.
```

**Justification for host access (https://www.faceit.com/*)** (**changed**)

```
The extension works only on faceit.com. On a match room page it detects the "Time to connect" countdown and a cancelled match, shows a note under the timer, and presses FACEIT's own requeue button. To tell whether the user is in a party it reads two things from FACEIT's own data service: the signed-in player's ID and the match's player list. Neither is stored or sent anywhere. They are used in the browser to work out a one-way code for the party, and only that code is sent to the extension's relay.
```

**Remote code**: No. All code is in the package. The relay answers with a
time or nothing, never with code.

**Data usage** (**changed**): tick **User activity**. In a party, pressing
"Skip this match" is passed to the relay, and that is a click leaving the
browser, even though it carries no name or ID. Tick nothing else. Then tick
the three statements certifying that data is not sold, not used for unrelated
purposes, and not used for creditworthiness. All three are true.

**Privacy policy** (**changed**: now required): this box takes a web link, not
text. Put the contents of `privacy-policy.md` on a public web page and paste
that page's address (starting with `https://`) here.

## Test instructions tab (**changed**; the box takes 500 characters at most, and this is 489)

```
Needs a FACEIT account in a live matchmaking match.

No account: the toolbar popup switches the extension on or off and sets the note's size.

With an account: while the match room shows "Time to connect", a small "Skip this match" button appears under the timer. If the match is cancelled because a player didn't connect, the extension presses Play on FACEIT's "Priority Requeue" card.

In a party where both have the extension, one member's "Skip this match" also skips it for the other.
```

## Distribution tab

Free. Visibility is your choice: **Public** lists it in the store, **Unlisted**
gives it a link without listing it, and **Private** limits it to testers you
name. Unlisted is a low-risk way to try a real install first.
