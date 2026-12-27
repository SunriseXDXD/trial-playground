import { stepOf } from "./steps.ts";

const STEPS = [
  { name: "找问题", how: "写了几章之后，点「找三个问题」，AI 会从稿子里找出三处空白来问你。还没有密钥的话，先在「设置」里填；不想用 AI，就点「我自己有个问题」。" },
  { name: "答一句", how: "挑一个想写的问题，点「答一句」，写下你自己的答案。几个字就够，写完才看得到 AI 的提示。" },
  { name: "开枝试写", how: "点答案下面的「开枝试写」，起个名字，就在一条枝条上接着写。主稿不会变，写坏了也没关系。" },
  { name: "收拢", how: "写够了，点页面上方的「树」，再点这条枝旁边的「收拢」，和主稿放在一起比，然后决定采用、搁置还是留作枯枝。采用之前，主稿一个字都不会动。" },
];

type Props = Parameters<typeof stepOf>[0] & { onClose: () => void };

/** 第一次用时，告诉作者现在该做哪一步。走完或者点了「不用了」就不再出现 */
export function Steps({ onClose, ...progress }: Props) {
  const step = stepOf(progress);
  if (step >= STEPS.length) return null;
  return (
    <section className="steps" aria-label="第一次用，照着走一遍">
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
