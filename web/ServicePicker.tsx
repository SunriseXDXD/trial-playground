import type { ServiceInfo } from "../src/ai/services.ts";
import type { SettingsView } from "../src/server/server.ts";
import type { ServiceId } from "../src/settings.ts";

type SelectProps = { settings: SettingsView; disabled?: boolean; onChoose: (service: ServiceId) => void };

const lacking = ({ id, ready }: ServiceInfo, { custom }: SettingsView) => (ready ? "" : id === "custom" && custom.baseURL === "" ? "（还没有填）" : "（还没有密钥）");

/** 选哪家 AI 来读稿子 */
export function ServiceSelect({ settings, disabled, onChoose }: SelectProps) {
  return (
    <label className="field">
      <span>交给谁读</span>
      <select value={settings.service} disabled={disabled} onChange={({ target }) => onChoose(target.value as ServiceId)}>
        {settings.services.map((info) => (
          <option key={info.id} value={info.id}>
            {info.label}
            {lacking(info, settings)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 用在右边一栏和弹窗里：选一家，缺什么就去设置里填 */
export function ServicePicker({ onSettings, ...props }: SelectProps & { onSettings: () => void }) {
  return (
    <div className="picker">
      <ServiceSelect {...props} />
      <button type="button" className="quiet" onClick={onSettings}>
        设置
      </button>
    </div>
  );
}
