// Stub Type
// TODO Complete this class/interface/type

/**
 * Config of one Microsoft To Do TargetProviderInstance, stored in `TargetProviderInstance.config`.
 */
export interface ToDoConfig {
    /** Serialized MSAL token cache of the signed-in account */
    tokenCache: string
    /** Id of the Microsoft account the token cache belongs to */
    accountId: string
    /** Id of the task list Tasks are published to, chosen from `ToDoClient.listTaskLists` */
    listId: string
}
