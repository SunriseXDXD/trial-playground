import { useEffect, useRef } from "react";

export type Destination = { destination: string; model: string };
type Props = Destination & { scope: string; onAgree: () => void; onRefuse: () => void };

/** 第一次把稿子发给某一家之前，先征得同意 */
export function Consent({ destination, model, scope, onAgree, onRefuse }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} className="glass consent" aria-labelledby="consent-title" onCancel={onRefuse}>
      <h2 id="consent-title">把稿子发给{destination.replace(/（.*$/, "")}？</h2>
      <p>
        {scope}会发给 {destination}，由模型 {model} 阅读。
      </p>
      <p>调用 1 次，回答格式不对时再加 1 次。如果收费，由密钥的主人支付。同意之后，在刷新或关闭页面之前不再询问。</p>
      <div className="actions">
        <button type="button" className="button primary" onClick={onAgree}>
          同意并发送
        </button>
        <button type="button" className="button" onClick={onRefuse}>
          不发送
        </button>
      </div>
    </dialog>
  );
}
