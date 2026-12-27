import { stepOf } from "./steps.ts";

const STEPS = [
  { name: "找问题", how: "写过几章后，点「找三个问题」，AI 会读你的稿子，就没写到的地方提问。还没有密钥，先在「设置」里填。不用 AI，就点「我自己有个问题」。" },
  { name: "答一句", how: "挑一个想写的问题，点「答一句」，写下你的第一反应。写完，就能让 AI 推你一把。" },
  { name: "开枝试写", how: "点答案下面的「开枝试写」，起个名字，接着写。主稿不变。" },
  { name: "收拢", how: "写好了，点上方的「树」，再点这条枝旁边的「收拢」。看看改了哪里，再决定采用、搁置，还是留作枯枝。" },
];

type Props = Parameters<typeof stepOf>[0] & { onClose: () => void };

/** 第一次用时，告诉作者现在该做哪一步。走完或者点了「不用提醒了」就不再出现 */
export function Steps({ onClose, ...progress }: Props) {
  const step = stepOf(progress);
  if (step >= STEPS.length) return null;
  return (
    <section className="steps" aria-label="四步上手">
      <ol>
        {STEPS.map(({ name }, i) => (
          <li key={name} data-done={i < step || undefined} aria-current={i === step ? "step" : undefined}>
            {name}
          </li>
        ))}
      </ol>
      <p>{STEPS[step]!.how}</p>
      <button type="button" className="quiet" onClick={onClose}>
        不用提醒了
      </button>
    </section>
  );
}
