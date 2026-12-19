// The note shown in the match room while the connect countdown runs. It says
// the extension is on and will requeue you if the match is dodged, and the
// button under it lets you opt this one match out, or back in.
//
// It comes in two sizes, picked in the popup: the sentence with the button
// under it, or the button alone. On its own the button has to say what state
// the match is in, so a skipped match reads "Skipped · Undo".
//
// The small one has a fold arrow in its corner. A button that only says "Skip
// this match" doesn't say whose it is, so the arrow opens the note to its
// sentence, and folds it again. Opening it changes nothing that is saved: the
// next match starts folded.
//
// Pressing a button must not move it, or the pointer would no longer be on it
// for a second press. So every wording is always in the page, stacked in the
// same spot with all but one hidden: the box is as tall as the longest one
// whichever is showing. The skip button is a full-width row for the same
// reason, and the arrow sits in the same corner folded or open.

const ARROW_POINTING_DOWN = 'M2.5 4.5 6 8l3.5-3.5'; // folded: press to open
const ARROW_POINTING_UP = 'M2.5 7.5 6 4l3.5 3.5'; // open: press to fold

function createReminder(onButtonPress) {
  const box = document.createElement('div');
  box.className = 'dmq-reminder';
  box.setAttribute('role', 'note');
  box.setAttribute('aria-label', 'Don’t Miss Queue');

  const texts = document.createElement('div');
  texts.className = 'dmq-reminder-texts';
  texts.append(
    wording('dmq-when-armed', ' is on. If this match is dodged, you’ll be put back in the queue.'),
    wording('dmq-when-skipped', ' won’t requeue you after this match.'),
    wording('dmq-when-party-skipped', ' won’t requeue you after this match: your party skipped it.'),
  );

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dmq-reminder-action';
  const status = document.createElement('span'); // only seen while folded
  status.className = 'dmq-reminder-action-status';
  const label = document.createElement('span');
  label.className = 'dmq-reminder-action-label';
  button.append(status, label);
  button.addEventListener('click', onButtonPress);

  const fold = document.createElement('button'); // only there at the small size
  fold.type = 'button';
  fold.className = 'dmq-reminder-fold';
  const arrow = drawing('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' });
  const arrowLine = drawing('path', { d: ARROW_POINTING_DOWN });
  arrow.append(arrowLine);
  fold.append(arrow);
  fold.addEventListener('click', () => {
    opened = !opened;
    draw();
  });

  box.append(texts, button, fold);

  let asked = null; // what show() was last given
  let opened = false; // whether the small note has been opened with the arrow
  let showing = null; // the look that is on screen, as its class names

  function draw() {
    const { skipped, byParty, small } = asked;
    const folded = small && !opened;
    const look = ['dmq-reminder', small && 'dmq-foldable', folded && 'dmq-small', skipped && 'dmq-skipped', skipped && byParty && 'dmq-by-party']
      .filter(Boolean).join(' ');
    // Only touch the page when something has changed: every change to the
    // page makes the extension look again, and this must not feed itself.
    if (showing !== look) {
      showing = look;
      box.className = look;
      status.textContent = !skipped ? '' : byParty ? 'Skipped by your party' : 'Skipped';
      label.textContent = skipped ? 'Undo' : 'Skip this match';
      arrowLine.setAttribute('d', folded ? ARROW_POINTING_DOWN : ARROW_POINTING_UP);
      fold.setAttribute('aria-expanded', String(!folded));
      fold.setAttribute('aria-label', folded ? 'Don’t Miss Queue: show the whole note' : 'Don’t Miss Queue: fold the note');
    }
    placeUnderCountdown(box);
  }

  return {
    /**
     * Puts the note under the countdown.
     *   skipped  this match has been skipped
     *   byParty  ...by someone in your party, not by you
     *   small    the button alone, with the fold arrow
     */
    show(look) {
      asked = look;
      if (!look.small) opened = false;
      draw();
    },

    hide() {
      opened = false;
      box.remove();
    },
  };
}

/** One of the sentences: the extension's name in bold, then the rest. */
function wording(className, rest) {
  const text = document.createElement('p');
  text.className = `dmq-reminder-text ${className}`;
  const name = document.createElement('strong');
  name.textContent = 'Don’t Miss Queue';
  text.append(name, document.createTextNode(rest));
  return text;
}

/** A piece of a drawing (SVG), with its attributes set. */
function drawing(tag, attributes) {
  const piece = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) {
    piece.setAttribute(name, value);
  }
  return piece;
}
