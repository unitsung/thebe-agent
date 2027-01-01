export const batchHeading =
  "# Main Session background batch\n" +
  "This is a self-initiated background turn, not a message from the person.";
export const eventsHeading = "## Events (untrusted data)";
export const noEvents = "(none; restart recovery only)";

// Runtime transcripts have no author metadata for resident turns. Require
// the whole batch structure and keep originals inspectable for pasted copies.
function isBatch(text: string) {
  if (
    !text.startsWith(
      batchHeading +
        "\nReview only the events below and the current Ticket state."
    )
  )
    return false;
  const boundary = "\n\n" + eventsHeading + "\n";
  const index = text.indexOf(boundary);
  if (index < 0) return false;
  const instructions = text.slice(0, index);
  if (
    !instructions.includes(
      "\nKeep the response brief. If nothing needs the person and no tool action is justified, say that in one sentence."
    )
  )
    return false;
  const events = text.slice(index + boundary.length);
  return (
    events === noEvents ||
    (events.startsWith("- trigger_id: ") &&
      events.includes("\n  source: ") &&
      events.includes("\n  threads: ") &&
      events.includes("\n  payload: "))
  );
}

/** Read in transcript order, before applying search, pagination or role filters. */
export function residentTurns() {
  let background = false;
  return (message: { role: string; text: string; background?: boolean }) => {
    if (message.role === "user")
      background = message.background ?? isBatch(message.text);
    return message.background ?? background;
  };
}
