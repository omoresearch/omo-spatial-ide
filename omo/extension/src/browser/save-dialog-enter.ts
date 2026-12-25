import { ConfirmSaveDialog } from '@theia/core/lib/browser/dialogs';
import { Key } from '@theia/core/lib/browser/keyboard/keys';

/** look7 K146: the button Enter means: the focused one, else the main one. */
export function enterButton<T extends { contains?(other: unknown): boolean }>(buttons: readonly T[], focused: unknown, main: T | undefined): T | undefined {
    return buttons.find(b => b === focused) ?? main;
}

/**
 * look7 K146: in Theia's "save the changes?" dialog Enter closed the dialog without an answer, and no answer means
 * "Don't Save". So Enter on Save All (and on Cancel) dropped the changes. Enter now presses the button that has the focus.
 */
export function fixSaveDialogEnter(): void {
    const proto = ConfirmSaveDialog.prototype as unknown as { handleEnter(event: KeyboardEvent): boolean | void; addAcceptAction(element: HTMLElement): void };
    // The main button's own Enter listener accepted before its answer was set. Its click sets the answer first.
    proto.addAcceptAction = function (this: { addKeyListener(element: HTMLElement, key: Key, run: () => void): void }, element: HTMLElement): void {
        this.addKeyListener(element, Key.ENTER, () => element.click());
    };
    proto.handleEnter = function (this: { node: HTMLElement; acceptButton?: HTMLButtonElement }): boolean | void {
        const buttons = Array.from(this.node.querySelectorAll('button'));
        const pick = enterButton(buttons, this.node.ownerDocument.activeElement, this.acceptButton);
        if (!pick) return false;
        pick.click();
    };
}
