import { redactSecrets } from '../redact.js';
import { moreResultsLine, renderTextBlock } from '../tool-helpers.js';
export function mapUsageSummary(totals) {
    const record = totals !== null && typeof totals === 'object'
        ? totals
        : {};
    return {
        modelCalls: typeof record.model_calls === 'number' ? record.model_calls : 0,
        inputTokens: typeof record.tokens?.input_tokens_total === 'number'
            ? record.tokens.input_tokens_total
            : 0,
        outputTokens: typeof record.tokens?.output_tokens_total === 'number'
            ? record.tokens.output_tokens_total
            : 0,
        effectiveUsd: redactSecrets(typeof record.cost?.effective_usd === 'string' ? record.cost.effective_usd : '0'),
    };
}
export function mapAgentSummary(agent) {
    return {
        id: redactSecrets(agent.id),
        name: redactSecrets(agent.name),
        state: redactSecrets(agent.state),
        ...(agent.activity !== undefined
            ? {
                activityState: redactSecrets(agent.activity.state),
                lastActivityAt: redactSecrets(agent.activity.last_activity_at),
            }
            : {}),
        ...(agent.parent_agent_id !== undefined
            ? { parentAgentId: redactSecrets(agent.parent_agent_id) }
            : {}),
        ...(agent.agent_profile_id !== undefined
            ? { agentProfileId: redactSecrets(agent.agent_profile_id) }
            : {}),
        ...(agent.subagent_key !== undefined
            ? { subagentKey: redactSecrets(agent.subagent_key) }
            : {}),
        createdAt: redactSecrets(agent.created_at),
        updatedAt: redactSecrets(agent.updated_at),
        ...(agent.archived_at !== undefined ? { archivedAt: redactSecrets(agent.archived_at) } : {}),
        ...(agent.usage !== undefined && agent.usage !== null
            ? { usage: mapUsageSummary(agent.usage) }
            : {}),
    };
}
export function mapSubagentSummary(node) {
    return {
        id: redactSecrets(node.id),
        name: redactSecrets(node.name),
        state: redactSecrets(node.state),
        ...(node.activity !== undefined
            ? {
                activityState: redactSecrets(node.activity.state),
                lastActivityAt: redactSecrets(node.activity.last_activity_at),
            }
            : {}),
        ...(node.parent_agent_id !== undefined
            ? { parentAgentId: redactSecrets(node.parent_agent_id) }
            : {}),
        ...(node.agent_profile_id !== undefined
            ? { agentProfileId: redactSecrets(node.agent_profile_id) }
            : {}),
        ...(node.subagent_key !== undefined
            ? { subagentKey: redactSecrets(node.subagent_key) }
            : {}),
        hasSubagents: node.has_subagents,
        createdAt: redactSecrets(node.created_at),
        updatedAt: redactSecrets(node.updated_at),
        ...(node.archived_at !== undefined ? { archivedAt: redactSecrets(node.archived_at) } : {}),
    };
}
export function mapAncestorSummary(node) {
    return {
        id: redactSecrets(node.id),
        name: redactSecrets(node.name),
        state: redactSecrets(node.state),
        ...(node.activity?.state !== undefined
            ? { activityState: redactSecrets(node.activity.state) }
            : {}),
        ...(node.parent_agent_id !== undefined
            ? { parentAgentId: redactSecrets(node.parent_agent_id) }
            : {}),
        ...(node.agent_profile_id !== undefined
            ? { agentProfileId: redactSecrets(node.agent_profile_id) }
            : {}),
        ...(node.subagent_key !== undefined
            ? { subagentKey: redactSecrets(node.subagent_key) }
            : {}),
        hasSubagents: node.has_subagents === true,
        createdAt: redactSecrets(node.created_at),
        updatedAt: redactSecrets(node.updated_at),
        ...(node.archived_at !== undefined ? { archivedAt: redactSecrets(node.archived_at) } : {}),
    };
}
export function mapAgentActivity(agent) {
    const activity = agent.activity;
    return {
        ...(activity?.state !== undefined
            ? { state: redactSecrets(activity.state) }
            : {}),
        ...(activity?.last_activity_at !== undefined
            ? { lastActivityAt: redactSecrets(activity.last_activity_at) }
            : {}),
        openQuestions: activity?.open_interactions?.question_count ?? 0,
        openPermissionRequests: activity?.open_interactions?.permission_request_count ?? 0,
        runningProcesses: activity?.running_processes?.count ?? 0,
        workingSubagents: activity?.working_subagents?.count ?? 0,
    };
}
export function renderAgentList(value, maxChars) {
    const lines = [
        `Agents (${value.agents.length}) in project ${value.projectId} [${value.scope}]:`,
    ];
    if (value.agents.length === 0)
        lines.push('No agents found.');
    for (const agent of value.agents) {
        const state = agent.activityState !== undefined ? `${agent.state} / ${agent.activityState}` : agent.state;
        const usage = agent.usage !== undefined
            ? ` · usage: ${agent.usage.modelCalls} call(s), $${agent.usage.effectiveUsd}`
            : '';
        const stateText = agent.state === 'archived' && agent.archivedAt !== undefined
            ? `${state} ${agent.archivedAt}`
            : state;
        const archived = agent.state !== 'archived' && agent.archivedAt !== undefined
            ? ` · archived ${agent.archivedAt}`
            : '';
        lines.push(`- ${agent.name} (${agent.id}) — ${stateText}${usage}${archived}`);
    }
    if (value.nextCursor !== null) {
        lines.push(moreResultsLine('omnara_list_agents', value.nextCursor));
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
export function renderGetAgent(value, maxChars) {
    const state = value.activity.state !== undefined
        ? `${value.agentState} / ${value.activity.state}`
        : value.agentState;
    const lines = [
        `Agent ${value.agentName} (${value.agentId}) — ${state}`,
        `Project: ${value.projectId}`,
        `Open interactions: ${value.activity.openQuestions} question(s), ${value.activity.openPermissionRequests} permission request(s)`,
        `Running processes: ${value.activity.runningProcesses}; working subagents: ${value.activity.workingSubagents}`,
    ];
    if (value.currentConfigId !== undefined)
        lines.push(`Current config: ${value.currentConfigId}`);
    if (value.ancestors !== undefined && value.ancestors.length > 0) {
        const chain = value.ancestors
            .map((ancestor) => `${ancestor.name} (${ancestor.id})`)
            .join(' > ');
        const more = value.ancestorsOmitted !== undefined ? ` (+${value.ancestorsOmitted} more omitted)` : '';
        lines.push(`Ancestors: ${chain}${more}`);
    }
    if (value.usage !== undefined) {
        lines.push(`Usage: ${value.usage.modelCalls} model calls, ${value.usage.inputTokens} input tokens, ${value.usage.outputTokens} output tokens, $${value.usage.effectiveUsd}`);
    }
    if (value.archivedAt !== undefined)
        lines.push(`Archived: ${value.archivedAt}`);
    return renderTextBlock(lines.join('\n'), maxChars);
}
function watchNextStepLine(agentId) {
    const id = redactSecrets(agentId);
    return `Next: call omnara_watch_agent(action: "start", agentId: "${id}", notify: "followup") to wake on reply, or omnara_wait_for_update if watching — do not sleep/poll with bash.`;
}
function watchResultLines(value) {
    if (value.watchStarted === undefined)
        return [];
    if (value.watchStarted === true) {
        const notify = value.watchNotify ?? 'off';
        if (value.watchAlreadyActive === true) {
            const armed = value.watchArmedNotify ?? notify;
            return [
                `Watch already active (armed notify ${armed}, requested ${notify} not applied); next: omnara_wait_for_update.`,
            ];
        }
        const baseline = value.watchBaselineSequence !== undefined
            ? `, baseline sequence ${value.watchBaselineSequence}`
            : '';
        return [`Watch started (notify ${notify}${baseline}); next: omnara_wait_for_update.`];
    }
    const reason = value.watchSkipped ?? 'watch_error';
    const hint = value.watchHint ?? 'Watch not started.';
    return [`Watch not started (${reason}): ${hint}`];
}
export function renderLaunchAgent(value, maxChars) {
    const lines = [
        `${value.replayed ? 'Replayed' : 'Launched'} agent ${value.agentName} (${value.agentId}) in project ${value.projectId}.`,
    ];
    if (value.inputId !== undefined)
        lines.push(`Initial input: ${value.inputId}`);
    if (value.agentConfigId !== undefined) {
        const format = value.configSourceFormat !== undefined ? ` (${value.configSourceFormat})` : '';
        lines.push(`Config: ${value.agentConfigId}${format}`);
    }
    if (value.budgetCount !== undefined) {
        lines.push(`Budgets: ${value.budgetCount}${value.budgetIntervals ? ` (${value.budgetIntervals.join(', ')})` : ''}`);
    }
    if (value.toolCount !== undefined) {
        lines.push(`Tools added: ${value.toolCount}`);
    }
    lines.push(`Retry key: ${value.idempotencyKey}`);
    lines.push(watchNextStepLine(value.agentId));
    lines.push(...watchResultLines(value));
    return renderTextBlock(lines.join('\n'), maxChars);
}
export function renderSendMessage(value, maxChars) {
    const outcome = value.replayed ? 'replayed' : 'accepted';
    const lines = [
        `Message ${outcome} for agent ${value.agentId}: input ${value.inputId} (${value.inputState}, ${value.deliveryMode}).`,
    ];
    if (value.scheduledFor !== undefined)
        lines.push(`Scheduled for: ${value.scheduledFor}`);
    lines.push(`Retry key: ${value.idempotencyKey}`);
    lines.push(watchNextStepLine(value.agentId));
    lines.push(...watchResultLines(value));
    return renderTextBlock(lines.join('\n'), maxChars);
}
export function renderCancelAgent(value, maxChars) {
    if (value.target === 'backlog_input') {
        return renderTextBlock(value.ok
            ? `Queued input ${value.inputId} canceled for agent ${value.agentId}.`
            : `Queued input ${value.inputId} was not canceled for agent ${value.agentId}.`, maxChars);
    }
    const lines = [
        `Cancel requested for agent ${value.agentId} (affected: ${String(value.affected)}, runtime cancel requested: ${String(value.runtimeCancelRequested)}).`,
    ];
    if (value.eventId !== undefined)
        lines.push(`Event: ${value.eventId}`);
    return renderTextBlock(lines.join('\n'), maxChars);
}
export function renderArchiveAgent(value, maxChars) {
    const lines = [`Archived agent ${value.agentName} (${value.agentId}); state: ${value.agentState}.`];
    if (value.archivedAt !== undefined)
        lines.push(`Archived at: ${value.archivedAt}`);
    return renderTextBlock(lines.join('\n'), maxChars);
}
//# sourceMappingURL=agent-mappers.js.map