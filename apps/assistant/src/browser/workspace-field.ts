import type {FillVerification} from './action-feedback.ts';
export const fieldViewKey = 'aegisObservedFields';
export type FieldStatus = FillVerification['status'];
export type FieldView = [result: number, call: number, field: FieldStatus][];
