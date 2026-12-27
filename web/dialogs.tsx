import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ServiceOptions } from "../src/ai/services.ts";
import type { Archive } from "../src/store.ts";
import { type Chapter, countChars, joinChapters } from "../src/text.ts";
import { checkService } from "./api.ts";
import { isIncomplete } from "./ServicePicker.tsx";

/** 弹出来的一块 */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="glass dialog" aria-labelledby="dialog-title" onCancel={onClose}>
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}

export type Destination = { destination: string; model: string };
const shortName = (destination: string) => destination.replace(/（.*$/, "");

type ConsentProps = Destination & { scope: string; calls: string; onAgree: () => void; onRefuse: () => void };

/** 第一次把稿子发给某一家之前，先征得同意 */
export function Consent({ destination, model, scope, calls, onAgree, onRefuse }: ConsentProps) {
  return (
    <Dialog title={`把稿子发给${shortName(destination)}？`} onClose={onRefuse}>
      <p>
        {scope}会发给 {destination}，由模型 {model} 阅读。
      </p>
      <p>{calls}。如果收费，由密钥的主人支付。同意之后，在刷新或关闭页面之前不再询问。</p>
      <div className="actions">
        <button type="button" className="button primary" onClick={onAgree}>
          同意并发送
        </button>
        <button type="button" className="button" onClick={onRefuse}>
          不发送
        </button>
      </div>
    </Dialog>
  );
}

type FirstReadProps = {
  bookName: string;
  chapters: number;
  chars: number;
  choice: ServiceOptions;
  /** 选服务商的那一组控件 */
  picker: ReactNode;
  onAgree: (destination: string) => void;
  onRefuse: () => void;
};

/** 第一次打开一份稿子：说明会整理什么、发给谁、调用几次，同意后马上开始 */
export function FirstRead({ bookName, chapters, chars, choice, picker, onAgree, onRefuse }: FirstReadProps) {
  const [target, setTarget] = useState<Destination | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    setTarget(null);
    setProblem("");
    if (isIncomplete(choice)) return;
    let current = true;
    const timer = setTimeout(() => {
      checkService(choice, "read").then(
        (found) => current && setTarget(found),
        (error: Error) => current && setProblem(error.message),
      );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [choice]);

  return (
    <Dialog title="整理一份故事资料？" onClose={onRefuse}>
      <p>AI 会把《{bookName}》从头读一遍，记下人物、每章的情节和伏笔，放在右边的“故事资料”里。你可以随时改。</p>
      {picker}
      {target && (
        <p>
          {chapters} 章共 {chars} 字，会发给 {target.destination}，由模型 {target.model} 阅读。大约调用 {chapters > 1 ? chapters + 1 : 1}{" "}
          次，如果收费，由密钥的主人支付。
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
      <div className="actions">
        <button type="button" className="button primary" disabled={!target} onClick={() => onAgree(target!.destination)}>
          同意并开始整理
        </button>
        <button type="button" className="button" onClick={onRefuse}>
          先不整理
        </button>
      </div>
    </Dialog>
  );
}

type NewBookProps = { paste: boolean; onDone: (name: string, text: string) => void; onClose: () => void };

/** 新写一本，或者把已经写好的粘贴进来 */
export function NewBook({ paste, onDone, onClose }: NewBookProps) {
  return (
    <Dialog title={paste ? "粘贴稿子" : "新写一本"} onClose={onClose}>
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onDone(String(data.get("name")), String(data.get("text") ?? ""));
        }}
      >
        <label className="field">
          <span>书名</span>
          <input name="name" className="own" required maxLength={60} pattern=".*\S.*" autoComplete="off" autoFocus />
        </label>
        {paste && (
          <label className="field">
            <span>稿子</span>
            <textarea name="text" className="own" rows={9} required />
          </label>
        )}
        <div className="actions">
          <button type="submit" className="button primary">
            {paste ? "下一步" : "开始写"}
          </button>
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Dialog>
  );
}

type PreviewProps = { bookName: string; chapters: Chapter[]; onDone: (chapters: Chapter[]) => void; onClose: () => void };

/** 写入之前，先看看分章对不对 */
export function Preview({ bookName, chapters: found, onDone, onClose }: PreviewProps) {
  const [chapters, setChapters] = useState(found);
  return (
    <Dialog title={`《${bookName}》分成了 ${chapters.length} 章`} onClose={onClose}>
      <p>{found.length > 1 ? "章名可以直接改。分错的，可以并到上一章。" : "没有认出章名，整篇算一章。打开之后，可以在正文里分章。"}</p>
      <ol className="preview">
        {chapters.map((chapter, i) => (
          <li key={chapter.id}>
            <input
              className="own"
              aria-label={`第 ${i + 1} 章的章名`}
              value={chapter.title}
              onChange={({ target }) => setChapters(chapters.with(i, { ...chapter, title: target.value }))}
            />
            <p>
              {countChars(chapter.text)} 字。{chapter.text.trim().slice(0, 40)}
            </p>
            {i > 0 && (
              <button type="button" className="quiet" onClick={() => setChapters(chapters.with(i - 1, joinChapters(chapters[i - 1]!, chapter)).toSpliced(i, 1))}>
                并到上一章
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="actions">
        <button type="button" className="button primary" autoFocus onClick={() => onDone(chapters)}>
          打开
        </button>
        <button type="button" className="button" onClick={onClose}>
          取消
        </button>
      </div>
    </Dialog>
  );
}

type ConflictProps = { bookName: string; onUpdate: () => void; onCopy: () => void; onKeep: () => void; onClose: () => void };

/** 同名的书已经在，内容又不一样 */
export function Conflict({ bookName, onUpdate, onCopy, onKeep, onClose }: ConflictProps) {
  return (
    <Dialog title={`《${bookName}》已经在这里了`} onClose={onClose}>
      <p>文件里的内容和这里的不一样。可能是你在这里接着写过，也可能是文件更新了。</p>
      <ul className="choices">
        <li>
          <button type="button" className="button primary" onClick={onKeep}>
            打开这里的
          </button>
          <p>接着上次写，不用这个文件。</p>
        </li>
        <li>
          <button type="button" className="button" onClick={onUpdate}>
            用文件更新主稿
          </button>
          <p>主稿换成文件里的内容，在这里写的也会换掉。现在的主稿会先存档，随时能恢复；枝条和你改过的故事资料都不变。</p>
        </li>
        <li>
          <button type="button" className="button" onClick={onCopy}>
            另存为一本新书
          </button>
          <p>两本都留着，资料分开整理。</p>
        </li>
      </ul>
    </Dialog>
  );
}

export const timeOf = (iso: string) => {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  const today = date.toDateString() === new Date().toDateString();
  return today ? time : `${date.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })} ${time}`;
};

type ExportProps = { name: string; onDone: (format: "docx" | "txt") => void; onClose: () => void };

/** 导出主稿或一条枝 */
export function Export({ name, onDone, onClose }: ExportProps) {
  return (
    <Dialog title={`导出${name}`} onClose={onClose}>
      <p>只有章名和正文，没有问题、提示和故事资料。</p>
      <div className="actions">
        <button type="button" className="button primary" onClick={() => onDone("docx")}>
          导出 Word
        </button>
        <button type="button" className="button" onClick={() => onDone("txt")}>
          导出 txt
        </button>
        <button type="button" className="button" onClick={onClose}>
          取消
        </button>
      </div>
    </Dialog>
  );
}

type ArchivesProps = { archives: Archive[]; folder: string; busy: boolean; onRestore: (id: string) => void; onClose: () => void };

export function Archives({ archives, folder, busy, onRestore, onClose }: ArchivesProps) {
  return (
    <Dialog title="存档" onClose={onClose}>
      <p>
        写的字随写随存，这里是可以回去的几个时刻。换枝条、调整章节、采用枝条或改法之前会自动存档，一直写时每 10 分钟也存一次。想马上存一份，按{" "}
        {/Mac/.test(navigator.userAgent) ? "⌘" : "Ctrl"}+S。
      </p>
      <p>恢复到以前的样子时，现在的也会留着。</p>
      <ol className="archives">
        {archives.map(({ id, at, message }, i) => (
          <li key={id}>
            <time dateTime={at}>{timeOf(at)}</time>
            <span>{message}</span>
            {i === 0 ? (
              <span className="hint">现在</span>
            ) : (
              <button type="button" className="quiet" disabled={busy} onClick={() => onRestore(id)}>
                恢复
              </button>
            )}
          </li>
        ))}
      </ol>
      <p className="hint">存在这台电脑的 {folder}</p>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          关闭
        </button>
      </div>
    </Dialog>
  );
}
