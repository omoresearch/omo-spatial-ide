import { ViewContainerPart } from '@theia/core/lib/browser/view-container';

/**
 * look7 K152: after every resize Theia made a side view (Git, Search, Files) ignore the mouse for 100 ms from the next
 * time the pointer came in. A quick first click went through it to the panel behind, which took the keys: a commit
 * message typed after that click was lost without a word.
 */
export function fixFirstClickInViews(): void {
    (ViewContainerPart.prototype as unknown as { handleResize(): void }).handleResize = () => undefined;
}
