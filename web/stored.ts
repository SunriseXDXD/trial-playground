import { useEffect, useState } from "react";

function read<T>(storage: Storage, key: string, initial: T): T {
  try {
    const saved = storage.getItem(key);
    return saved === null ? initial : (JSON.parse(saved) as T);
  } catch {
    return initial;
  }
}

/** 会记住的状态。存不下（比如稿子太长）时照常使用，只是刷新后要重新打开稿子 */
export function useStored<T>(storage: Storage, key: string, initial: T) {
  const [value, setValue] = useState(() => read(storage, key, initial));
  useEffect(() => {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch {
      storage.removeItem(key);
    }
  }, [storage, key, value]);
  return [value, setValue] as const;
}
