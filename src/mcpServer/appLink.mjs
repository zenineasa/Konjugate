/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The server's way to the Konjugate app open on this computer (src/agentLink.mjs, docs/proposals/mcpServer.md, stage 2): found when a
// tool first needs it, found again if the app was closed and opened since, and named to the app by the agent's client, as the client
// named itself when it connected (so the app can say "Proposed by claude-code" and ask about a confidential project once per agent).

import { connectToAgentLink } from '../agentLink.mjs';
import { ToolInputError } from './protocol.mjs';

export const appNotOpen = 'Konjugate is not open on this computer, or its Settings › AI agents › "Let agents work on open projects" is off. Ask the person to open Konjugate (and the project), or work on a file instead: new_model or open_model, then open_in_app.';

// `userData`: the app's profile folder, which names its link; null when the server runs without the app (the repository's own
// `node src/mcpServer/main.mjs`), where there is no app to reach. `agent()`: the client's { name, version }.
export function createAppLink({ userData, agent = () => ({}), connect = connectToAgentLink }) {
    let connection = null;
    let connecting = null;

    async function current() {
        if (!userData) return null;
        if (connection?.open) return connection;
        connecting ??= connect({ userData, agent: agent() }).finally(() => { connecting = null; });
        connection = await connecting;
        return connection;
    }

    return {
        available: Boolean(userData),
        // Whether an app answers now, for list_app_projects to say so rather than fail.
        async reachable() {
            return Boolean(await current());
        },
        // A request to the app; the app's refusal (a window closed, a confidential project the person did not show, a proposal set
        // aside) is the tool's own error, for the agent to read.
        async request(method, params = {}, options = {}) {
            const link = await current();
            if (!link) throw new ToolInputError(appNotOpen);
            try {
                return await link.request(method, params, options);
            } catch (error) {
                if (options.signal?.aborted) throw error;
                throw new ToolInputError(error.message);
            }
        },
        close() {
            connection?.close();
            connection = null;
        }
    };
}
