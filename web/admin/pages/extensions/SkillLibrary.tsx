import { Button, Modal, Tag } from "@douyinfe/semi-ui-19";
import { IconDownload } from "@douyinfe/semi-icons";
import type { RankedSkill } from "../../../../src/agent/extensions/skill-directory.ts";
import type { PluginsOverview } from "../../../../src/agent/extensions/plugins.ts";
import { CardList, Remote, useRemote } from "../../shared/CardList.tsx";
import { EntityCard } from "../../shared/EntityCard.tsx";
import type { AdminAction, AdminApi, Skill } from "../../shared/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import { compactTokens } from "../usage/costs.ts";
import { ExtensionIcon } from "./ExtensionDetails.tsx";

export type Board = "recommended" | "popular" | "weekly" | "new";

type Offer = RankedSkill & { path?: string; note?: string };

export function installedSkill(skills: Skill[], offer: Offer) {
  return skills.some(
    (skill) =>
      skill.name === offer.skillId ||
      skill.name === offer.name ||
      Boolean(
        skill.sourceUrl?.includes("/" + offer.source + "/") &&
        skill.sourceUrl.includes("/" + offer.skillId + "/")
      )
  );
}

/** The skills.sh boards, or a search across it once a query is entered. */
export function SkillLibrary({
  board,
  query,
  skills,
  apiCall,
  action,
  busy,
}: {
  board: Board;
  query: string;
  skills: Skill[];
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { copy, t } = useTaskLabels();
  const search = query.length >= 2 ? query : "";
  const source = useRemote(`${board}:${search}`, async (): Promise<Offer[]> => {
    if (search) {
      return (
        await apiCall("/v1/skills/directory?q=" + encodeURIComponent(search))
      ).hits as Offer[];
    }
    const ranked = async (name: string) =>
      (await apiCall("/v1/skills/directory/board?board=" + name))
        .hits as Offer[];
    if (board !== "recommended") return ranked(board);
    // Hand-picked packs first, then the official publishers' best.
    const [overview, popular] = await Promise.all([
      apiCall("/v1/plugins") as unknown as Promise<PluginsOverview>,
      ranked("popular").catch(() => []),
    ]);
    const packs: Offer[] = overview.recommendedSkills.map((pack) => ({
      id: pack.source + "/" + pack.name,
      name: pack.name,
      skillId: pack.name,
      source: pack.source,
      note: pack.description,
      official: true,
      ...(pack.path ? { path: pack.path } : {}),
    }));
    const picked = new Set(packs.map((pack) => pack.id));
    return [
      ...packs,
      ...popular.filter((row) => row.official && !picked.has(row.id)),
    ];
  });

  const add = (offer: Offer) =>
    Modal.confirm({
      title: copy("添加这个技能？", "Add this skill?"),
      content: (
        <>
          {offer.source} / {offer.skillId}
          <p>
            {copy(
              "第三方指令，添加后默认停用，请检查内容再启用。",
              "Third-party instructions. Added disabled; review before enabling."
            )}
          </p>
        </>
      ),
      okText: copy("添加", "Add"),
      cancelText: t("Cancel"),
      onOk: () =>
        action(
          () =>
            apiCall("/v1/skills/directory/install", "POST", {
              source: offer.source,
              name: offer.skillId,
              path: offer.path,
            }),
          copy("已添加到我的技能", "Added to my skills")
        ),
    });

  return (
    <Remote
      source={source}
      title={copy("暂时连不上 skills.sh", "Cannot reach skills.sh")}
    >
      {(offers) => (
        <CardList
          key={board + search}
          rows={offers}
          empty={copy("没有找到技能", "No skills found")}
          render={(offer) => (
            <EntityCard
              key={offer.id}
              icon={<ExtensionIcon name={offer.name} source={offer.source} />}
              title={offer.name}
              subtitle={offer.source}
              description={
                offer.note ??
                offer.description ??
                (board === "recommended"
                  ? copy(
                      "官方发布者的热门技能",
                      "A popular skill from an official publisher"
                    )
                  : undefined)
              }
              tags={
                <>
                  {offer.official && (
                    <Tag color="blue">{copy("官方", "Official")}</Tag>
                  )}
                  {Boolean(offer.installs) && (
                    <span>
                      <IconDownload /> {compactTokens(offer.installs!)}
                    </span>
                  )}
                  {Boolean(offer.weekly) && (
                    <span>
                      {copy("本周 ", "This week ") +
                        compactTokens(offer.weekly!)}
                    </span>
                  )}
                </>
              }
              actions={
                installedSkill(skills, offer) ? (
                  <Tag color="green">{copy("已添加", "Added")}</Tag>
                ) : (
                  <Button
                    size="small"
                    icon={<IconDownload />}
                    disabled={busy}
                    onClick={() => add(offer)}
                  >
                    {copy("添加", "Add")}
                  </Button>
                )
              }
            />
          )}
        />
      )}
    </Remote>
  );
}
