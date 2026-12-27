import type { ServiceInfo, ServiceOptions } from "../src/ai/services.ts";

const CUSTOM = "custom";

type Props = {
  services: ServiceInfo[];
  choice: ServiceOptions;
  /** 自带的测试稿可以用演示数据 */
  sample: boolean;
  disabled?: boolean;
  onChoose: (choice: ServiceOptions) => void;
};

/** 地址和模型名称还没填完 */
export const isIncomplete = (choice: ServiceOptions) => !choice.service && !(choice.baseURL?.trim() && choice.model?.trim());

/** 选哪家 AI 来读稿子 */
export function ServicePicker({ services, choice, sample, disabled, onChoose }: Props) {
  const selected = choice.service ?? CUSTOM;
  return (
    <>
      <label className="field">
        <span>交给谁读</span>
        <select
          value={selected}
          disabled={disabled}
          onChange={({ target }) => onChoose(target.value === CUSTOM ? { baseURL: "", model: "" } : { service: target.value })}
        >
          {sample && <option value="demo">演示数据（不联网）</option>}
          {services.map(({ id, label, ready }) => (
            <option key={id} value={id}>
              {label}
              {ready ? "" : "（还没有密钥）"}
            </option>
          ))}
          <option value={CUSTOM}>其他服务商或本机模型</option>
        </select>
      </label>
      {selected === CUSTOM && (
        <>
          <label className="field">
            <span>地址</span>
            <input
              type="url"
              placeholder="https://api.moonshot.cn/v1"
              value={choice.baseURL ?? ""}
              onChange={({ target }) => onChoose({ ...choice, baseURL: target.value })}
            />
          </label>
          <label className="field">
            <span>模型名称</span>
            <input value={choice.model ?? ""} onChange={({ target }) => onChoose({ ...choice, model: target.value })} />
          </label>
          <p className="hint">名称以服务商的文档为准。密钥放在环境变量 AI_API_KEY 里，本机模型不需要。</p>
        </>
      )}
    </>
  );
}
