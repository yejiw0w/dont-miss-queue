// The auto-requeue feature. While it is running it watches the match room. When
// a match it saw in its connect countdown turns into a cancelled one, it
// presses FACEIT's requeue button. It presses it once per match.
//
// It acts only on that change. Opening the room of a match that was already
// cancelled (from your match history, say) does nothing, and neither does
// switching the feature on after the cancellation, so you are never put in a
// queue you didn't expect.
//
// During the countdown it shows a note that it is on, with a button to leave
// this one match alone. In a party, that skip is passed on to the other
// members who have the extension (see party-skip.js).

function createAutoRequeue() {
  const seenConnecting = new Set(); // matches this tab saw in the connect countdown
  const requeued = new Set(); // matches the button was already pressed for
  let skippedMatchId = null; // the match that is not to be requeued
  let skippedByParty = false; // whether a party member skipped it, not you
  let reminderSize = 'small'; // how much of the note to show: see shared/settings.js
  let observer = null;

  const reminder = createReminder(() => {
    const matchId = currentMatchId();
    if (!matchId) return;
    // Saved rather than just remembered, so it survives a page reload and
    // every open FACEIT tab agrees. main.js hands the saved values back.
    const skipping = skippedMatchId !== matchId;
    skippedMatchId = skipping ? matchId : null;
    skippedByParty = false;
    saveSettings({ skippedMatchId, skippedByParty });
    if (skipping) {
      partySkip.tell(matchId);
    } else {
      partySkip.untell();
    }
    check();
  });

  // Answers from the relay can arrive after the feature has been switched
  // off. They are ignored then, like everything else.
  const partySkip = createPartySkip({
    // Someone in your party pressed "Skip this match": leave it alone here too.
    onSkip(matchId) {
      if (!observer) return;
      if (matchId === currentMatchId() && matchId !== skippedMatchId) {
        skippedMatchId = matchId;
        skippedByParty = true;
        saveSettings({ skippedMatchId, skippedByParty });
      }
      check();
    },
    onSettled() {
      if (observer) check();
    },
  });

  function showReminder(matchId) {
    const skipped = matchId === skippedMatchId;
    // Hidden means no note as a matter of course. A skipped match still gets
    // the small one, so a skip can always be seen and undone.
    if (reminderSize === 'hidden' && !skipped) {
      reminder.hide();
      return;
    }
    reminder.show({ skipped, byParty: skipped && skippedByParty, small: reminderSize !== 'full' });
  }

  function check() {
    const matchId = currentMatchId();
    const state = matchId ? readMatchState() : null;

    if (state === 'connecting') {
      seenConnecting.add(matchId);
      partySkip.listen(matchId);
      showReminder(matchId);
      return;
    }
    partySkip.stopListening();
    reminder.hide();

    if (state !== 'cancelled' || !seenConnecting.has(matchId)) return;
    if (requeued.has(matchId) || matchId === skippedMatchId) return;

    // In a party, ask one last time whether someone skipped. This comes back
    // here when the answer is in, or after a second if it isn't.
    if (!partySkip.settled(matchId)) return;

    // FACEIT keeps the button disabled while it can't be used. If it isn't
    // ready yet, the next change to the page runs this again.
    const button = findQueueButton();
    if (!button || button.disabled) return;

    requeued.add(matchId);
    button.click();
  }

  return {
    start() {
      if (observer) return;
      observer = new MutationObserver(check);
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      check();
    },

    stop() {
      if (!observer) return;
      observer.disconnect();
      observer = null;
      seenConnecting.clear();
      partySkip.stopListening();
      reminder.hide();
    },

    /** Hands over the saved settings this feature goes by. */
    useSettings(settings) {
      skippedMatchId = settings.skippedMatchId;
      skippedByParty = settings.skippedByParty;
      reminderSize = settings.reminderSize;
      partySkip.setSeen(settings.partySkipSeen);
      if (observer) check();
    },
  };
}
