import { MAIN, MAX_BRANCH_NAME } from "../src/config.ts";
import type { Chapter } from "../src/text.ts";
import type { BranchView } from "../src/tree.ts";
import { Dialog, timeOf } from "./dialogs.tsx";
import { Glass } from "./glass.tsx";
import { pathTo } from "./passages.ts";

type PathProps = {
  branch: string;
  branches: BranchView[];
  /** 正在看树 */
  onTree: boolean;
  onOpen: (branch: string) => void;
  onFork: () => void;
  onShowTree: () => void;
};

/** 上边的一条：现在写在主稿上，还是哪条枝上 */
export function Path({ branch, branches, onTree, onOpen, onFork, onShowTree }: PathProps) {
  const steps = [{ id: MAIN, title: "主稿" }, ...pathTo(branches, branch)];
  return (
    <Glass className="path" role="navigation" aria-label="写在哪里" bezel={18} strength={60} frost={6}>
      <ol>
        {steps.map(({ id, title }) => (
          <li key={id}>
            <button type="button" aria-current={id === branch || undefined} title={title} onClick={() => onOpen(id)}>
              {title}
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="quiet" onClick={onFork}>
        开枝试写
      </button>
      <button type="button" className="quiet" aria-pressed={onTree} onClick={onShowTree}>
        树
      </button>
    </Glass>
  );
}

type TreeProps = {
  branch: string;
  branches: BranchView[];
  chapters: Chapter[];
  onOpen: (branch: string) => void;
  onExport: (branch: string) => void;
};

/** 树页：主稿和所有枝条，点一条就打开它 */
export function Tree({ branch, branches, chapters, onOpen, onExport }: TreeProps) {
  const row = (id: string, title: string, about: string) => (
    <div className="limb" data-current={id === branch || undefined}>
      <button type="button" className="open" aria-current={id === branch || undefined} onClick={() => onOpen(id)}>
        <strong>{title}</strong>
        <span>
          {id === branch && "正在写。"}
          {about}
        </span>
      </button>
      <button type="button" className="quiet" aria-label={`导出${title}`} onClick={() => onExport(id)}>
        导出 txt
      </button>
    </div>
  );
  const under = (parentId: string) => {
    const grown = branches.filter((b) => b.parentId === parentId);
    if (grown.length === 0) return null;
    return (
      <ul>
        {grown.map(({ id, title, startChapterId, written, savedAt }) => {
          const start = chapters.find((c) => c.id === startChapterId)?.title;
          return (
            <li key={id}>
              {row(id, title, `${start ? `从「${start}」分出去，` : ""}新增 ${written} 字，${timeOf(savedAt)}\u00a0保存`)}
              {under(id)}
            </li>
          );
        })}
      </ul>
    );
  };
  return (
    <main className="manuscript tree" aria-label="树">
      <article>
        {row(MAIN, "主稿", "现在认定的版本")}
        {under(MAIN)}
        {branches.length === 0 && (
          <p className="hint">还没有枝条。写到拿不准的地方，点上面的「开枝试写」，在枝条上试着写。写成什么样，主稿都不会变。</p>
        )}
      </article>
    </main>
  );
}

type ForkProps = { from: string; chapter: string; onDone: (title: string) => void; onClose: () => void };

/** 开枝试写 */
export function Fork({ from, chapter, onDone, onClose }: ForkProps) {
  return (
    <Dialog title="开枝试写" onClose={onClose}>
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault();
          onDone(String(new FormData(event.currentTarget).get("title")));
        }}
      >
        <p>
          从{from}现在的样子分出去，接着写「{chapter}」。在枝条上怎么改，{from}都不会变，随时可以切换回来。
        </p>
        <label className="field">
          <span>想试什么？用一句话记下来，就是这条枝的名字</span>
          <input name="title" className="own" required maxLength={MAX_BRANCH_NAME} pattern=".*\S.*" autoComplete="off" autoFocus />
        </label>
        <div className="actions">
          <button type="submit" className="button primary">
            开始试写
          </button>
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Dialog>
  );
}
