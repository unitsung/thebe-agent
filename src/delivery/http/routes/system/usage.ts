import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { agentError, invalidBody } from "../../protocol/parsing.ts";
import { PRODUCT_HTTP_PATH } from "../../http-helpers.ts";

export async function handleUsageRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const {
    tokenUsage,
    costBudget,
    modelPrice,
    usageSummary,
    backgroundBudget,
    backgroundBudgetSuggestion,
  } = PRODUCT_HTTP_PATH;
  if (
    context.path !== tokenUsage &&
    context.path !== costBudget &&
    context.path !== modelPrice &&
    context.path !== usageSummary &&
    context.path !== backgroundBudget &&
    context.path !== backgroundBudgetSuggestion
  ) {
    return undefined;
  }
  if (!context.agent) return agentUnavailable();
  const { agent, request } = context;

  if (context.path === usageSummary || context.path === tokenUsage) {
    if (request.method !== "GET") {
      return methodNotAllowed("Use GET for usage summary");
    }
    try {
      if (context.path === tokenUsage) {
        const days = context.url.searchParams.get("days");
        return json(
          await agent.getTokenUsage(days === null ? undefined : Number(days))
        );
      }
      return json(await agent.getBackgroundBudgetSummary());
    } catch (error) {
      return agentError(error);
    }
  }

  const blocked = quiescedWrite(context);
  if (blocked) return blocked;

  if (context.path === costBudget || context.path === modelPrice) {
    if (request.method !== "PUT")
      return methodNotAllowed("Use PUT to update cost settings");
    try {
      const input = await readJson(request);
      return json(
        context.path === costBudget
          ? await agent.setCostBudget(input)
          : await agent.setModelPrice(input)
      );
    } catch (error) {
      return agentError(error);
    }
  }

  if (context.path === backgroundBudget) {
    if (request.method !== "PUT") {
      return methodNotAllowed("Use PUT to set the background token budget");
    }
    try {
      const body = await readJson(request);
      if (
        body.dailyTokens !== undefined &&
        (typeof body.dailyTokens !== "number" ||
          !Number.isSafeInteger(body.dailyTokens) ||
          body.dailyTokens < 0)
      ) {
        return invalidBody("dailyTokens must be a non-negative integer");
      }
      let thresholds: number[] | undefined;
      if (body.thresholds !== undefined) {
        if (!Array.isArray(body.thresholds)) {
          return invalidBody(
            "thresholds must be an array of numbers greater than 0 and at most 1"
          );
        }
        thresholds = [];
        for (const item of body.thresholds) {
          if (
            typeof item !== "number" ||
            !Number.isFinite(item) ||
            item <= 0 ||
            item > 1
          ) {
            return invalidBody(
              "thresholds items must be numbers greater than 0 and at most 1"
            );
          }
          thresholds.push(item);
        }
      }
      if (body.dailyTokens === undefined && thresholds === undefined) {
        return invalidBody("dailyTokens or thresholds required");
      }
      return json(
        await agent.setDailyBackgroundTokenBudget(body.dailyTokens, thresholds)
      );
    } catch (error) {
      return agentError(error);
    }
  }

  if (request.method !== "POST") {
    return methodNotAllowed("Use POST to resolve the budget suggestion");
  }
  try {
    const body = await readJson(request);
    if (body.action !== "accept" && body.action !== "ignore") {
      return invalidBody('action must be "accept" or "ignore"');
    }
    return json(await agent.resolveBackgroundBudgetSuggestion(body.action));
  } catch (error) {
    return agentError(error);
  }
}

function methodNotAllowed(message: string): Response {
  return json({ ok: false, error: message, code: "method_not_allowed" }, 405);
}
