import { expectContract } from "../../support/contracts.ts";
import { describe, expect, it } from "vitest";
import {
  buildCardsContract,
  CARD_EXAMPLES,
  cardCatalogPrompt,
} from "../../../src/agent/capabilities/contracts/cards-contract.ts";

describe("Card catalog", () => {
  it("matches the checked-in contract file (THEBE_UPDATE_CONTRACT=1 rewrites it)", async () => {
    await expectContract("cards.json", buildCardsContract());
  });

  it("teaches the model exactly the cards in the contract", () => {
    const prompt = cardCatalogPrompt();
    for (const [type, payload] of Object.entries(CARD_EXAMPLES)) {
      expect(prompt).toContain(`thebe:${type} ${JSON.stringify(payload)}`);
    }
  });
});
