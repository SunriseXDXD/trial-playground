/** 用法不对。提示可以直接给使用者看，不附带程序内部的报错信息 */
export class UsageError extends Error {}

/** 还差一步才能做：没写答案不能推一把，种子满了不能再开枝 */
export class NotYetError extends UsageError {}
