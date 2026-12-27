/** 逐个处理，同时最多 atOnce 个。有一个出错就不再开始新的，等手上的做完再把错误交出来 */
export async function takeTurns<T>(items: T[], atOnce: number, work: (item: T) => Promise<unknown>, stopped = () => false): Promise<void> {
  const queue = [...items];
  const errors: unknown[] = [];
  const worker = async () => {
    while (queue.length > 0 && errors.length === 0 && !stopped()) {
      const item = queue.shift()!; // 看到还有就马上取走，中间不能等别的事，否则会被别人先取走
      try {
        await work(item);
      } catch (error) {
        errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  if (errors.length > 0) throw errors[0];
}
