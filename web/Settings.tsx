import { type FormEvent, type ReactNode, useRef, useState } from "react";
import type { ServiceInfo } from "../src/ai/services.ts";
import type { SettingsView, TestResult } from "../src/server/server.ts";
import { MAX_STYLE_CHARS } from "../src/config.ts";
import type { Purpose, ServiceId } from "../src/settings.ts";
import * as api from "./api.ts";
import { Dialog } from "./dialogs.tsx";
import { ServiceSelect } from "./ServicePicker.tsx";

type Props = {
  settings: SettingsView;
  onSettings: (settings: SettingsView) => void;
  /** 换书的位置。先把打开着的书存好 */
  onMove: (folder: string, bring: boolean) => Promise<api.Moved>;
  onClose: () => void;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const PURPOSES: Record<Purpose, string> = { think: "找问题、改原句、写草稿用的模型", check: "检查枝条影响用的模型", read: "整理故事资料用的模型" };
/** 密钥从哪里来 */
const WHERE: Record<ServiceId, string> = {
  claude: "在 platform.claude.com 申请密钥。也可以改用 ant auth login 登录，方法见 README。",
  deepseek: "在 platform.deepseek.com 申请密钥。",
  qwen: "在阿里云百炼申请密钥，地区选中国内地。",
  custom: "向服务商申请密钥。这台电脑上的模型不需要密钥。",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      <div>{children}</div>
    </section>
  );
}

/** 正文的字号和行距。拖动时马上看到效果，停下来才存 */
function Writing({ settings, onSettings }: Pick<Props, "settings" | "onSettings">) {
  const { size, leading } = settings.editor;
  const [problem, setProblem] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const change = (editor: SettingsView["editor"]) => {
    onSettings({ ...settings, editor });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api.changeSettings({ editor }).then(() => setProblem(""), (error) => setProblem(messageOf(error))), 300);
  };
  return (
    <Section title="写作时的字">
      <div className="ranges">
        <label className="field">
          <span>字号 {size}</span>
          <input type="range" min={15} max={28} value={size} onChange={({ target }) => change({ leading, size: Number(target.value) })} />
        </label>
        <label className="field">
          <span>行距 {leading}</span>
          <input type="range" min={1.4} max={2.8} step={0.1} value={leading} onChange={({ target }) => change({ size, leading: Number(target.value) })} />
        </label>
      </div>
      <p className="specimen">正文会以这样的字号和行距显示。只改变屏幕上的样子，稿子和导出的文件不变。</p>
      {problem && <p role="alert">{problem}</p>}
    </Section>
  );
}

/** 写作风格。停下来就存，离开输入框也存。text 自己留一份，免得别的设置存好时把刚写的冲掉 */
function WritingStyle({ settings, onSettings }: Pick<Props, "settings" | "onSettings">) {
  const [text, setText] = useState(settings.style);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = (style: string) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    api.changeSettings({ style }).then(
      (next) => {
        onSettings(next);
        setProblem("");
        setStatus("已保存。");
      },
      (error) => setProblem(messageOf(error)),
    );
  };
  return (
    <>
      <label className="field">
        <span>写作风格，可以不填</span>
        <textarea
          className="own"
          rows={5}
          maxLength={MAX_STYLE_CHARS}
          placeholder="比如：多用短句，少用比喻。只写主角看得见的，不写心里怎么想。"
          value={text}
          onChange={({ target }) => {
            setText(target.value);
            setStatus("");
            clearTimeout(timer.current);
            timer.current = setTimeout(() => save(target.value), 500);
          }}
          onBlur={() => timer.current !== undefined && save(text)}
        />
      </label>
      <p className="hint">每次让 AI 写，这段话都会加进系统提示词，和稿子一起发给 AI 服务商。没说到的，照你前文的写法。最多 {MAX_STYLE_CHARS} 字。</p>
      <p role="status">{status}</p>
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}

/** 允不允许 AI 写正文。点一下马上生效 */
function AiWrites({ settings, onSettings }: Pick<Props, "settings" | "onSettings">) {
  const [problem, setProblem] = useState("");
  return (
    <Section title="让 AI 写">
      <label className="check">
        <input
          type="checkbox"
          checked={settings.aiWrites}
          onChange={({ target }) => api.changeSettings({ aiWrites: target.checked }).then((next) => (setProblem(""), onSettings(next)), (error) => setProblem(messageOf(error)))}
        />
        允许 AI 写正文
      </label>
      <p className="hint">打开后，AI 先问清楚，再写草稿。你采用后才会放进枝条，主稿不变。</p>
      {problem && <p role="alert">{problem}</p>}
      <WritingStyle {...{ settings, onSettings }} />
    </Section>
  );
}

function KeyField({ info }: { info: ServiceInfo }) {
  const now = { saved: "已保存，更换时再填", env: `正在使用环境变量 ${info.keyName}，也可以在这里填`, none: "粘贴密钥" }[info.key ?? "none"];
  return (
    <label className="field">
      <span>密钥</span>
      <input type="password" name="key" autoComplete="off" spellCheck={false} placeholder={now} />
    </label>
  );
}

/** 选哪家 AI、用哪个模型、密钥，和测试连接 */
function Service({ settings, onSettings }: Pick<Props, "settings" | "onSettings">) {
  const { service, custom, models } = settings;
  const info = settings.services.find((s) => s.id === service)!;
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [tested, setTested] = useState<TestResult | null>(null);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setStatus("");
    setProblem("");
    setTested(null);
    try {
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const data = new FormData(form.current!);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    // 不是 Claude 的话，三件事都用同一个模型
    const one = (purpose: Purpose) => (service === "claude" ? text(purpose) : text("model"));
    const change =
      service === "custom"
        ? { custom: { baseURL: text("baseURL"), model: text("model") } }
        : { models: { ...models, [service]: { think: one("think"), check: one("check"), read: one("read") } } };
    onSettings(await api.changeSettings(change));
    if (text("key") === "") return;
    onSettings(await api.saveKey(service, text("key")));
    form.current!.querySelector<HTMLInputElement>("[name=key]")!.value = "";
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    attempt(async () => {
      await save();
      setStatus("已保存。");
    });
  };

  return (
    <Section title="AI 服务商">
      <ServiceSelect
        settings={settings}
        disabled={busy}
        onChoose={(next) => attempt(async () => onSettings(await api.changeSettings({ service: next })))}
      />
      <form key={service} ref={form} className="fields" onSubmit={submit}>
        {service === "custom" ? (
          <>
            <label className="field">
              <span>地址</span>
              <input type="url" name="baseURL" required placeholder="https://api.moonshot.cn/v1" defaultValue={custom.baseURL} />
            </label>
            <label className="field">
              <span>模型名称，以服务商的文档为准</span>
              <input name="model" required pattern=".*\S.*" autoComplete="off" spellCheck={false} defaultValue={custom.model} />
            </label>
          </>
        ) : service === "claude" ? (
          (Object.keys(PURPOSES) as Purpose[]).map((purpose) => (
            <label key={purpose} className="field">
              <span>{PURPOSES[purpose]}</span>
              <input name={purpose} autoComplete="off" spellCheck={false} placeholder={info.models![purpose]} defaultValue={models.claude?.[purpose]} />
            </label>
          ))
        ) : (
          <label className="field">
            <span>模型</span>
            <input name="model" autoComplete="off" spellCheck={false} placeholder={info.models!.think} defaultValue={models[service]?.think} />
          </label>
        )}
        {service !== "custom" && <p className="hint">不填，就用框里灰色显示的默认模型。</p>}
        <KeyField info={info} />
        <p className="hint">
          {WHERE[service]}密钥只存在这台电脑上，和书分开存放，保存后不再显示。
        </p>
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy}>
            保存
          </button>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => {
              if (!form.current!.reportValidity()) return;
              attempt(async () => {
                await save();
                setStatus("正在测试");
                setTested(await api.testConnection());
                setStatus("");
              });
            }}
          >
            测试连接
          </button>
          {info.key === "saved" && (
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() =>
                attempt(async () => {
                  onSettings(await api.saveKey(service, null));
                  setStatus("密钥已删除。");
                })
              }
            >
              删掉密钥
            </button>
          )}
        </div>
        <p className="hint">测试前会先保存，再向每个模型发送一句固定的话，不发送稿子。可能产生少量费用。</p>
        <div role="status">
          {status && <p>{status}</p>}
          {tested && (
            <ul className="tested">
              {tested.results.map(({ model, problem }) => (
                <li key={model}>
                  {model}：{problem ?? "能用"}
                </li>
              ))}
            </ul>
          )}
        </div>
        {problem && <p role="alert">{problem}</p>}
      </form>
    </Section>
  );
}

/** 书放在哪里 */
function Books({ settings, onMove }: Pick<Props, "settings" | "onMove">) {
  const { folder, fixed } = settings.books;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  return (
    <Section title="稿子放在哪里">
      <p className="where">{folder}</p>
      {fixed ? (
        <p className="hint">这个位置由环境变量 TRIAL_PLAYGROUND_BOOKS 指定。要更换，请修改这个变量。</p>
      ) : (
        <form
          className="fields"
          onSubmit={async (event) => {
            event.preventDefault();
            const target = event.currentTarget;
            const data = new FormData(target);
            setBusy(true);
            setProblem("");
            setStatus("");
            try {
              const { before, brought } = await onMove(String(data.get("folder")), data.has("bring"));
              target.reset();
              setStatus(`已更换。${brought > 0 ? `复制了 ${brought} 本书。` : ""}原来的仍保留在 ${before}。`);
            } catch (error) {
              setProblem(messageOf(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            <span>新位置。写完整的路径，没有这个文件夹会自动新建</span>
            <input name="folder" required pattern=".*\S.*" autoComplete="off" spellCheck={false} placeholder={/^[A-Z]:/i.test(folder) ? "D:\\小说" : "/Users/你的名字/小说"} />
          </label>
          <label className="check">
            <input type="checkbox" name="bring" defaultChecked />
            把现在的书复制过去，原来的保留
          </label>
          <div className="actions">
            <button type="submit" className="button" disabled={busy}>
              换到这里
            </button>
          </div>
          <p role="status">{status}</p>
          {problem && <p role="alert">{problem}</p>}
        </form>
      )}
    </Section>
  );
}

/** 设置。每一块各管各的，改了马上生效 */
export function Settings({ settings, onSettings, onMove, onClose }: Props) {
  return (
    <Dialog title="设置" className="settings" onClose={onClose}>
      <div className="scroll">
        <Writing {...{ settings, onSettings }} />
        <Service {...{ settings, onSettings }} />
        <AiWrites {...{ settings, onSettings }} />
        <Books {...{ settings, onMove }} />
        <Section title="使用记录">
          <p>记录你什么时候找问题、答问题，写了多少字，用来了解这些问题有没有帮助。只有时间、字数和编号，不含稿子、问题和答案。记录存在每本书的文件夹里，不会上传。</p>
          <div className="actions">
            <a className="button" href={api.USAGE_URL} download>
              导出使用记录
            </a>
          </div>
        </Section>
      </div>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          关闭
        </button>
      </div>
    </Dialog>
  );
}
