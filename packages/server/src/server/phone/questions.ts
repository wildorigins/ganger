import type {
  AgentPermissionAction,
  AgentPermissionRequest,
  AgentPermissionResponse,
} from "@ganger/protocol/agent-types";
import { networkRequestHost } from "@ganger/protocol/network-request";
import {
  parseQuestionFormQuestions,
  questionShowsTextInput,
  type QuestionFormQuestion,
} from "@ganger/protocol/question-form";
import { clip, PhoneError, type PhoneOption, type PhoneQuestion } from "./phone-types.js";

/** Long enough that nobody is asked to allow a command they can only see the start of. */
const TEXT_LIMIT = 50_000;
const LABEL_LIMIT = 200;
const DENIED = "Denied by user";

/** What the user has answered so far of a form with several questions, by its request. */
export type OpenForms = Map<string, Record<string, string>>;

const PLAIN_ACTIONS: AgentPermissionAction[] = [
  { id: "accept", label: "Allow", behavior: "allow", variant: "primary" },
  { id: "reject", label: "Don't allow", behavior: "deny", variant: "danger" },
];
const PLAN_ACTIONS: AgentPermissionAction[] = [
  { id: "accept", label: "Go ahead", behavior: "allow", variant: "primary" },
  { id: "reject", label: "Don't", behavior: "deny", variant: "danger" },
];

function formOf(request: AgentPermissionRequest): QuestionFormQuestion[] | null {
  return request.kind === "question" ? parseQuestionFormQuestions(request.input) : null;
}

function actionsOf(request: AgentPermissionRequest): AgentPermissionAction[] {
  if (request.actions?.length) return request.actions;
  return request.kind === "plan" ? PLAN_ACTIONS : PLAIN_ACTIONS;
}

/** A phone shows one question at a time, so each further one of a form has an id of its own. */
function questionId(requestId: string, index: number): string {
  return index === 0 ? requestId : `${requestId}#${index}`;
}

function describe(request: AgentPermissionRequest): string {
  const plan = request.metadata?.planText ?? request.input?.plan;
  if (request.kind === "plan" && typeof plan === "string") return plan;
  const { detail } = request;
  const what = detail?.type === "shell" ? detail.command : null;
  const said = request.description?.trim() || request.title?.trim() || request.name;
  return what && !said.includes(what) ? `${said}\n${what}` : said;
}

/** The question a pending request puts to the user, or null for an address, which has its own. */
export function questionOf(
  request: AgentPermissionRequest,
  forms: OpenForms,
): PhoneQuestion | null {
  if (networkRequestHost(request)) return null;
  const form = formOf(request);
  if (!form) {
    const options = actionsOf(request).map(
      (action): PhoneOption => ({
        id: action.id,
        label: clip(action.label, LABEL_LIMIT),
        primary: action.variant === "primary",
      }),
    );
    const text = clip(describe(request), TEXT_LIMIT);
    return { requestId: request.id, text, options, freeText: false };
  }
  const index = nextQuestion(form, forms.get(request.id));
  const question = form[index]!;
  return {
    requestId: questionId(request.id, index),
    text: clip(question.question, TEXT_LIMIT),
    options: question.options.map((option, at) => ({
      id: String(at),
      label: clip(option.label, LABEL_LIMIT),
      primary: false,
    })),
    freeText: questionShowsTextInput(question),
  };
}

function nextQuestion(
  form: readonly QuestionFormQuestion[],
  answers: Record<string, string> | undefined,
): number {
  const index = form.findIndex((question) => answers?.[question.header] === undefined);
  return Math.max(0, index);
}

export type Answered =
  /** The form has another question before the agent hears anything. */
  | { kind: "more"; answers: Record<string, string> }
  | { kind: "done"; response: AgentPermissionResponse };

/** The pending request an answer is for. One that is gone was answered elsewhere. */
export function requestFor(
  pending: readonly AgentPermissionRequest[],
  requestId: string,
  forms: OpenForms,
): AgentPermissionRequest {
  const found = pending.find((request) => questionOf(request, forms)?.requestId === requestId);
  if (!found) throw new PhoneError("conflict", "That question is no longer open");
  return found;
}

export function answerFor(
  request: AgentPermissionRequest,
  answer: { optionId?: string; text?: string },
  forms: OpenForms,
): Answered {
  const form = formOf(request);
  if (!form) {
    const action = actionsOf(request).find((entry) => entry.id === answer.optionId);
    if (!action) throw new PhoneError("failed", "That is not one of the answers");
    const selected = request.actions?.length ? { selectedActionId: action.id } : {};
    const response: AgentPermissionResponse =
      action.behavior === "allow"
        ? { behavior: "allow", ...selected }
        : { behavior: "deny", message: DENIED, ...selected };
    return { kind: "done", response };
  }
  const given = forms.get(request.id) ?? {};
  const question = form[nextQuestion(form, given)]!;
  const answers = { ...given, [question.header]: answerText(question, answer) };
  if (form.some((entry) => answers[entry.header] === undefined)) return { kind: "more", answers };
  return {
    kind: "done",
    response: { behavior: "allow", updatedInput: { ...request.input, answers } },
  };
}

function answerText(
  question: QuestionFormQuestion,
  answer: { optionId?: string; text?: string },
): string {
  const text = answer.text?.trim();
  if (text && questionShowsTextInput(question)) return text;
  const picked = question.options.find((_, index) => String(index) === answer.optionId);
  if (picked) return picked.label;
  if (question.allowEmpty) return "";
  throw new PhoneError("failed", "That is not one of the answers");
}
