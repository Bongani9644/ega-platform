export interface ActionState {
  ok?: string;
  error?: string;
  /** set by actions that create something the page shows once, such as an invitation link in development */
  detail?: string;
}
export const initialState: ActionState = {};
