/** Starts a coach conversation with a question about what's on screen, and goes to it. */
import { startAssistantChat } from "../lib/assistantRunner";
import { chatPath, useGo } from "../lib/navigation";

// Spec: BODY-17
export default function AskCoach({ question }: { question: string }) {
  const go = useGo();
  return (
    <button
      type="button"
      className="btn btn-ghost store-link"
      onClick={() =>
        void startAssistantChat(question).then((id) => {
          // Null while the coach is busy answering elsewhere: show where.
          go(id === null ? "/assistant" : chatPath(id));
        })
      }
    >
      Ask the coach →
    </button>
  );
}
