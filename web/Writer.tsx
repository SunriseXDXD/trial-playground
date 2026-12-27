import { type ReactNode, useState } from "react";
import type { Ask, Commission, Draft } from "../src/commission.ts";
import { DRAFT_LENGTHS, MAIN, MAX_ANSWER_CHARS, MAX_WISH_CHARS } from "../src/config.ts";
import { countWords } from "../src/diff.ts";
import type { LocatedQuote } from "../src/quotes.ts";
import { type Chapter, countChars, fingerprint } from "../src/text.ts";
import { Marble } from "./glass.tsx";
import type { Drafts, Status } from "./Guide.tsx";

type Props = {
  /** 作者允许过 AI 写。设置还没读出来时为空 */
  allowed: boolean | null;
  /** 作者在设置里定过写作风格 */
  styled: boolean;
  branch: string;
  /** 接在哪一章后面 */
  chapter: Chapter;
  chapters: Chapter[];
  commissions: Commission[];
  /** 写了一半的要求和回答 */
  drafts: Drafts;
  focusId: string | null;
  scope: { text: string; tooLong: boolean };
  status: Status;
  /** 选服务商的那一组控件 */
  picker: ReactNode;
  nameOf: (branch: string) => string;
  onAllow: () => void;
  onStart: (wish: string, length: number) => void;
  onDraft: (key: string, text: string | null) => void;
  /** enough：没答的都由 AI 定，不用再问 */
  onReply: (commission: Commission, answers: Record<string, string | null>, enough: boolean) => void;
  /** 照这几条要点写 */
  onWrite: (commission: Commission, points: string[]) => void;
  onStop: (commission: Commission) => void;
  onUse: (commission: Commission, draft: Draft) => void;
  onDrop: (commission: Commission) => void;
  onFocus: (id: string, quote: LocatedQuote) => void;
};

/** 写了一半的字记在哪个名字下面 */
export const WISH = "wish";
export const askKey = ({ id }: Ask) => `ask:${id}`;
const pointsKey = ({ id }: Commission) => `points:${id}`;
/** 点了「你来定」 */
const LEFT = "你来定";

/** 正在请 AI 写的那一段。用过的和不用的不算 */
export const activeOn = (commissions: Commission[], branch: string) =>
  commissions.findLast((c) => c.branchId === branch && c.status !== "used" && c.status !== "dropped");

const About = ({ chars }: { chars: number }) => <>约 {chars} 字</>;

/** 开头：想写什么，写多长 */
function Start({ chapter, styled, drafts, scope, picker, busy, onDraft, onStart }: Pick<Props, "chapter" | "styled" | "drafts" | "scope" | "picker" | "onDraft" | "onStart"> & { busy: boolean }) {
  return (
    <form
      className="fields"
      onSubmit={(event) => {
        event.preventDefault();
        onStart(drafts[WISH] ?? "", Number(new FormData(event.currentTarget).get("length")));
      }}
    >
      <label className="field">
        <span>想写什么？</span>
        <textarea
          className="own"
          rows={3}
          maxLength={MAX_WISH_CHARS}
          placeholder="一句话就行。也可以不填，等 AI 来问。"
          value={drafts[WISH] ?? ""}
          onChange={({ target }) => onDraft(WISH, target.value)}
        />
      </label>
      <fieldset className="lengths">
        <legend className="hint">写多长？</legend>
        {DRAFT_LENGTHS.map((chars, i) => (
          <label key={chars}>
            <input type="radio" name="length" value={chars} defaultChecked={i === 0} />
            <About chars={chars} />
          </label>
        ))}
      </fieldset>
      <button type="submit" className="button primary" disabled={busy || scope.tooLong}>
        开始提问
      </button>
      <p className="hint">
        写好后，接在「{chapter.title}」后面。{scope.text}
      </p>
      <p className="hint">{styled ? "会照「设置」里的写作风格来写。" : "想定下文风，就在「设置」里填写作风格。"}</p>
      {picker}
    </form>
  );
}

/** 一轮问题。每个都要答，或者点「你来定」 */
function Round({ commission, drafts, focusId, busy, titleOf, ...on }: Pick<Props, "drafts" | "focusId" | "onDraft" | "onReply" | "onFocus"> & { commission: Commission; busy: boolean; titleOf: (id: string) => string }) {
  const { rounds } = commission;
  const asks = rounds.at(-1)!;
  /** 上次没发成功的，回答已经存下来了 */
  const saidOn = (ask: Ask) => drafts[askKey(ask)] ?? ask.answer ?? (ask.left ? LEFT : "");
  const answers = Object.fromEntries(asks.map((ask) => [ask.id, saidOn(ask) === LEFT ? null : saidOn(ask)]));
  const ready = Object.values(answers).every((said) => said === null || countWords(said) > 0);
  return (
    <form
      className="asks"
      onSubmit={(event) => {
        event.preventDefault();
        on.onReply(commission, answers, false);
      }}
    >
      <p className="hint">{rounds.length > 1 ? `还有 ${asks.length} 处要问清楚。` : "每题一句就行，拿不定的点「你来定」。"}</p>
      <ol>
        {asks.map((ask) => {
          const said = saidOn(ask);
          const left = said === LEFT;
          return (
            <li key={ask.id}>
              <p id={ask.id}>{ask.text}</p>
              <button type="button" className="quote" aria-pressed={focusId === askKey(ask)} onClick={() => on.onFocus(askKey(ask), ask.quote)}>
                <span>出处：{titleOf(ask.quote.chapterId)}</span>
                <q>{ask.quote.text}</q>
              </button>
              <div className="reply">
                {left ? (
                  <p>由 AI 定。</p>
                ) : (
                  <textarea
                    className="own"
                    rows={2}
                    aria-labelledby={ask.id}
                    placeholder="写一句"
                    maxLength={MAX_ANSWER_CHARS}
                    disabled={busy}
                    value={said}
                    onChange={({ target }) => on.onDraft(askKey(ask), target.value)}
                  />
                )}
                <button type="button" className="quiet" disabled={busy} onClick={() => on.onDraft(askKey(ask), left ? "" : LEFT)}>
                  {left ? "我来答" : LEFT}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="actions">
        <button type="submit" className="button primary" disabled={busy || !ready}>
          答好了
        </button>
        {rounds.length > 1 && (
          <button type="button" className="button" disabled={busy} onClick={() => on.onReply(commission, answers, true)}>
            不用再问，剩下的你来定
          </button>
        )}
      </div>
    </form>
  );
}

const Points = ({ commission }: { commission: Commission }) => (
  <ol className="points">
    {commission.points.map(({ text, by }, i) => (
      <li key={i}>
        {text}
        {by === "ai" && <span>AI 定的</span>}
      </li>
    ))}
  </ol>
);

const Text = ({ draft }: { draft: Draft }) => (
  <div className="draft">
    {draft.text.split("\n").map((line, i) => (
      <p key={i}>{line}</p>
    ))}
  </div>
);

/** 改要点，一行一条，改好就照着写 */
function EditPoints({ commission, drafts, onDraft, onWrite, onCancel }: Pick<Props, "drafts" | "onDraft" | "onWrite"> & { commission: Commission; onCancel: () => void }) {
  const key = pointsKey(commission);
  const text = drafts[key] ?? commission.points.map((p) => p.text).join("\n");
  return (
    <form
      className="reply"
      onSubmit={(event) => {
        event.preventDefault();
        onWrite(commission, text.split("\n"));
      }}
    >
      <label className="field">
        <span>要点，一行一条</span>
        <textarea className="own" rows={8} value={text} onChange={({ target }) => onDraft(key, target.value)} />
      </label>
      <div className="row">
        <button type="submit" className="small" disabled={text.trim() === ""}>
          照这样写
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => {
            onDraft(key, null);
            onCancel();
          }}
        >
          取消
        </button>
      </div>
    </form>
  );
}

/** 让 AI 写一段：先问清楚，再列要点、写草稿，作者采用了才进稿子 */
export function Writer({ allowed, styled, branch, chapter, chapters, commissions, drafts, focusId, scope, status, picker, nameOf, ...on }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const busy = status.kind === "finding";
  const now = activeOn(commissions, branch);
  const newest = now?.status === "drafted" ? now.drafts.at(-1)! : null;
  const titleOf = (id: string) => chapters.find((c) => c.id === id)?.title ?? "已不在稿子里的章节";
  const target = now && chapters.find((c) => c.id === now.chapterId);
  const old = commissions
    .flatMap((commission) => commission.drafts.map((draft) => ({ commission, draft })))
    .filter(({ commission, draft }) => draft !== newest && (commission.branchId === branch || draft.usedIn === branch))
    .reverse();

  if (allowed === null) return <p className="hint">设置还没读出来。请刷新页面再试。</p>;
  const invite = (
    <div className="allow">
      <p>AI 可以替你写一段。</p>
      <p className="hint">它先提问，问清楚了才动笔。写好的是草稿，你采用后才会放进枝条，主稿不变。</p>
      <button type="button" className="button primary" onClick={on.onAllow}>
        允许 AI 写
      </button>
      <p className="hint">只问这一次，所有书都有效。在「设置」里可以关掉。</p>
    </div>
  );

  return (
    <>
      {!allowed && invite}
      {allowed && !now && <Start {...{ chapter, styled, drafts, scope, picker, busy }} onDraft={on.onDraft} onStart={on.onStart} />}

      <div role="status" className="status" data-kind={status.kind}>
        {busy && (
          <span className="rolling">
            <Marble marble={null} />
            <Marble marble={null} />
            <Marble marble={null} />
          </span>
        )}
        {status.text && <p>{status.text}</p>}
        {busy && now && (
          <button type="button" className="button" onClick={() => on.onStop(now)}>
            停下
          </button>
        )}
      </div>

      {allowed && now?.status === "asking" && <Round key={now.rounds.length} commission={now} {...{ drafts, focusId, busy, titleOf }} {...on} />}

      {now && newest && (
        <section className="written">
          <h3>草稿，{countChars(newest.text)} 字</h3>
          {target && newest.after !== fingerprint(target) && <p className="hint">写完草稿以后，「{target.title}」又改过。采用前，先看看接不接得上。</p>}
          <Text draft={newest} />
          <div className="actions">
            <button type="button" className="button primary" disabled={busy || !target} onClick={() => on.onUse(now, newest)}>
              采用
            </button>
            {allowed && editing !== now.id && (
              <button type="button" className="button" disabled={busy} onClick={() => setEditing(now.id)}>
                改要点，重写
              </button>
            )}
          </div>
          <p className="hint">
            {target ? (branch === MAIN ? `采用时，先从主稿开一条枝，草稿接在「${target.title}」后面。主稿不变。` : `采用后，接在「${target.title}」后面。`) : "要接着写的那一章已经不在这里了。可以从草稿里复制需要的部分。"}
          </p>
        </section>
      )}

      {allowed && now && !busy && editing === now.id ? (
        <EditPoints
          commission={now}
          drafts={drafts}
          onDraft={on.onDraft}
          onWrite={(commission, points) => {
            setEditing(null);
            on.onWrite(commission, points);
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        now &&
        now.points.length > 0 && (
          <section className="written">
            <h3>要点</h3>
            <Points commission={now} />
            {allowed && now.status === "ready" && !busy && (
              <div className="actions">
                <button type="button" className="button primary" onClick={() => on.onWrite(now, now.points.map((p) => p.text))}>
                  照这样写
                </button>
                <button type="button" className="button" onClick={() => setEditing(now.id)}>
                  改要点
                </button>
              </div>
            )}
          </section>
        )
      )}

      {now && !busy && (
        <button type="button" className="quiet ask" onClick={() => on.onDrop(now)}>
          {newest ? "不用这份" : "不写了"}
        </button>
      )}

      {old.length > 0 && (
        <details>
          <summary>以前的草稿（{old.length}）</summary>
          <ul className="olds">
            {old.map(({ commission, draft }) => (
              <li key={draft.id}>
                <details>
                  <summary>
                    <q>{draft.text.split("\n")[0]}</q>
                    {countChars(draft.text)} 字{draft.usedIn && `，已放进${nameOf(draft.usedIn)}`}
                  </summary>
                  <Text draft={draft} />
                  {draft.usedIn === null && chapters.some((c) => c.id === commission.chapterId) && (
                    <button type="button" className="small" disabled={busy} onClick={() => on.onUse(commission, draft)}>
                      采用
                    </button>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
