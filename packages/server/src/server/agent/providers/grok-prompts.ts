import { z } from "zod";

import type { AgentPermissionResponse } from "../agent-sdk-types.js";
import type { ACPExtensionPrompt } from "./acp-agent.js";
import { splitMultiSelectAnswer } from "./question-card-answer.js";

const QuestionRequestSchema = z.object({
  toolCallId: z.string(),
  questions: z
    .array(
      z.object({
        question: z.string(),
        options: z.array(
          z.object({
            label: z.string(),
            description: z.string().nullish(),
            preview: z.string().nullish(),
          }),
        ),
        multiSelect: z.boolean().nullish(),
      }),
    )
    .min(1),
});

const PlanRequestSchema = z.object({
  toolCallId: z.string(),
  planContent: z.string().nullish(),
});

type GrokQuestion = z.infer<typeof QuestionRequestSchema>["questions"][number];

// The card files each answer under its question's header, so headers must differ.
function questionHeader(index: number, count: number): string {
  return count === 1 ? "Response" : `Question ${index + 1}`;
}

function readAnswers(response: AgentPermissionResponse): Record<string, unknown> {
  if (response.behavior !== "allow") return {};
  const answers = response.updatedInput?.answers;
  return typeof answers === "object" && answers !== null
    ? (answers as Record<string, unknown>)
    : {};
}

function pickedAnswers(question: GrokQuestion, answer: string): string[] {
  if (!question.multiSelect) return [answer];
  const { selected, custom } = splitMultiSelectAnswer(
    answer,
    question.options.map((option) => option.label),
  );
  return custom ? [...selected, custom] : selected;
}

function questionReply(
  questions: GrokQuestion[],
  response: AgentPermissionResponse,
): Record<string, unknown> {
  const given = readAnswers(response);
  const answers: Record<string, string[]> = {};
  questions.forEach((question, index) => {
    const answer = given[questionHeader(index, questions.length)];
    if (typeof answer === "string" && answer) {
      answers[question.question] = pickedAnswers(question, answer);
    }
  });
  return Object.keys(answers).length > 0
    ? { outcome: "accepted", answers }
    : { outcome: "cancelled" };
}

/**
 * Grok asks questions and presents plans through its own ACP requests. "cancelled" lets it carry
 * on without the answers, and for a plan keeps it in plan mode to ask what should change.
 */
export function parseGrokPrompt(
  method: string,
  params: Record<string, unknown>,
): ACPExtensionPrompt | null {
  switch (method.replace(/^_/, "")) {
    case "x.ai/ask_user_question": {
      const { questions, toolCallId } = QuestionRequestSchema.parse(params);
      return {
        toolCallId,
        request: {
          name: "ask_user_question",
          kind: "question",
          title: questions[0].question,
          input: {
            questions: questions.map((question, index) => ({
              question: question.question,
              header: questionHeader(index, questions.length),
              options: question.options.map((option) => ({
                label: option.label,
                ...(option.description ? { description: option.description } : {}),
                ...(option.preview ? { preview: option.preview } : {}),
              })),
              multiSelect: question.multiSelect === true,
              allowOther: true,
            })),
          },
        },
        reply: (response) => questionReply(questions, response),
      };
    }
    case "x.ai/exit_plan_mode": {
      const { planContent, toolCallId } = PlanRequestSchema.parse(params);
      return {
        toolCallId,
        request: {
          name: "exit_plan_mode",
          kind: "plan",
          title: "Plan",
          input: { plan: planContent ?? "" },
        },
        reply: (response) => ({
          outcome: response.behavior === "allow" ? "approved" : "cancelled",
        }),
      };
    }
    default:
      return null;
  }
}
