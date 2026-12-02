/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { t } from '../i18n.mjs';

export function validateProjectPassword(password, confirmation = '', confirm = false, initialError = '') {
    if (!confirm) return { valid: Boolean(password), message: password ? '' : initialError };
    if (password.length < 12) {
        const remaining = 12 - password.length;
        return {
            valid: false,
            message: t('dialogs.password.tooShort', { minimum: 12, count: remaining })
        };
    }
    if (!confirmation) return { valid: false, message: t('dialogs.password.confirm') };
    if (password !== confirmation) return { valid: false, message: t('dialogs.password.mismatch') };
    return { valid: true, message: '' };
}
