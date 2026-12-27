import { type FormEvent, type ReactNode, useRef, useState } from "react";
import type { ServiceInfo } from "../src/ai/services.ts";
import type { SettingsView, TestResult } from "../src/server/server.ts";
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

const PURPOSES: Record<Purpose, string> = { think: "找问题、改原句用的模型", check: "检查枝条影响用的模型", read: "整理故事资料用的模型" };
/** 密钥从哪里来 */
const WHERE: Record<ServiceId, string> = {
  claude: "密钥在 platform.claude.com 申请。也可以不填，用 ant auth login 登录代替，方法见 README。",
  deepseek: "密钥在 platform.deepseek.com 申请。",
  qwen: "密钥在阿里云百炼申请，要用中国内地地区的。",
  custom: "密钥向这家服务商申请。这台电脑上运行的模型不需要密钥。",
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
      <p className="specimen">正文会是这样的大小和行距。这只影响你在这里看到的样子，不改动稿子，也不影响导出的文件。</p>
      {problem && <p role="alert">{problem}</p>}
    </Section>
  );
}

function KeyField({ info }: { info: ServiceInfo }) {
  const now = { saved: "已经保存了，要换才填", env: `正在用环境变量 ${info.keyName} 里的，也可以在这里填`, none: "粘贴到这里" }[info.key ?? "none"];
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
      setStatus("保存好了。");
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
        {service !== "custom" && <p className="hint">模型空着就用默认的，也就是框里灰色的那个。</p>}
        <KeyField info={info} />
        <p className="hint">
          {WHERE[service]}密钥只存在这台电脑上，不和书放在一起，存好以后这里也不再显示。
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
                  setStatus("密钥删掉了。");
                })
              }
            >
              删掉密钥
            </button>
          )}
        </div>
        <p className="hint">测试会先保存，再给用到的每个模型发一句固定的话，不发稿子。如果收费，只有这一句话的钱。</p>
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
        <p className="hint">这个位置是用环境变量 TRIAL_PLAYGROUND_BOOKS 指定的，要换的话请改它。</p>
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
              setStatus(`换好了。${brought > 0 ? `带过去 ${brought} 本，` : ""}原来的那份还在 ${before}，没有动。`);
            } catch (error) {
              setProblem(messageOf(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            <span>换到哪个文件夹？写完整的位置，没有的话会新建</span>
            <input name="folder" required pattern=".*\S.*" autoComplete="off" spellCheck={false} placeholder={/^[A-Z]:/i.test(folder) ? "D:\\小说" : "/Users/你的名字/小说"} />
          </label>
          <label className="check">
            <input type="checkbox" name="bring" defaultChecked />
            把现在的书复制过去，原来的留着不动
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
        <Books {...{ settings, onMove }} />
        <Section title="使用记录">
          <p>工具会在每本书的文件夹里记下你什么时候找了问题、答了问题、写了多少字，用来看这些问题有没有帮上忙。只记时间、字数和编号，不记稿子、问题和答案的内容，也不会上传。</p>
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
