import type { Attachment } from 'svelte/attachments';

/** Moves focus to the element when it appears (for inputs that replace a label, such as rename). */
export const focusOnMount: Attachment<HTMLInputElement | HTMLTextAreaElement> = (element) => {
  element.focus();
  element.select();
};
