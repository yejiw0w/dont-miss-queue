# The name is the switch

A popup design set aside on 17 Dec 2026, kept because it was well liked. The
popup is one centred line, the extension's name, and the name is the switch:

- on: Don't Miss Queue, with Don't in orange
- off: Don't is struck out and faint, so it reads Miss Queue
- pointing at it shows what a press will do: the line appears, or goes, at once
- after a press it holds still until the pointer leaves
- the version number in the corner is the store link

It was replaced because a new user can't tell from it what the setting is or
that the name can be pressed.

`popup.html`, `popup.css` and `popup.js` are the popup exactly as it was built
and tested. To bring it back, copy the three files over the ones in
`extension/popup/`. They use the two fonts in `extension/fonts/` and
`extension/shared/settings.js`, and expect the popup to be 300px wide. The
`look-*.png` pictures show it in a real Chrome at twice its size.
