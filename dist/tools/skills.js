import { defineTool } from '@deepseek-ai/dsh-tools';
import { sdk as omnaraSdk } from '@omnara/sdk';
import { redactSecrets } from '../redact.js';
import { sliceCharsSafe, truncateToBytes } from '../event-projection.js';
import { READ_TIMEOUT_MS, RESOURCE_SORTS, OmnaraInvalidArgumentError, assertNotAborted, moreResultsLine, nextCursorOf, normalizeToolError, nullableStringSchema, paginationQuery, parseCursor, parsePageLimit, redactDeep, renderTextBlock, resolveOrgId, resolveScope, validateScopeArgs, } from '../tool-helpers.js';
import { presentersFor } from '../presentation.js';
const SKILL_ACTIONS = ['list', 'list_project', 'get', 'list_grants'];
const GRANT_SORTS = ['name', '-name', '-created_at', 'created_at'];
const OWNER_KINDS = ['org', 'project', 'user'];
const AVAILABILITY_SOURCES = ['direct', 'grant'];
const MAX_NAME_FILTER_CHARS = 200;
const MAX_SKILL_FILE_PATH_CHARS = 512;
const MAX_SKILL_FILES = 200;
const MAX_TARGET_PROJECT_NAME_CHARS = 256;
const SKILL_ID_PATTERN = /^skl_[a-z2-7]{26}$/u;
const PROJECT_ID_PATTERN = /^proj_[a-z2-7]{26}$/u;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const QUOTE_PATTERN = /["']/u;
const ALL_ARG_KEYS = [
    'action',
    'orgId',
    'projectId',
    'skillId',
    'name',
    'ownerKind',
    'ownerProjectId',
    'availabilitySource',
    'sort',
    'limit',
    'cursor',
];
const ALLOWED_ARG_KEYS = {
    list: [
        'action',
        'orgId',
        'name',
        'ownerKind',
        'ownerProjectId',
        'sort',
        'limit',
        'cursor',
    ],
    list_project: [
        'action',
        'orgId',
        'projectId',
        'name',
        'ownerKind',
        'ownerProjectId',
        'availabilitySource',
        'sort',
        'limit',
        'cursor',
    ],
    get: ['action', 'orgId', 'skillId'],
    list_grants: ['action', 'orgId', 'skillId', 'name', 'sort', 'limit', 'cursor'],
};
function invalid(message) {
    return new OmnaraInvalidArgumentError(message);
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function parseAction(value) {
    if (typeof value === 'string' && SKILL_ACTIONS.includes(value)) {
        return value;
    }
    throw invalid('action must be one of list, list_project, get, or list_grants.');
}
/** Reject unknown and cross-action arguments before any credential or network work. */
function rejectIrrelevantArgs(args, action) {
    const allowed = ALLOWED_ARG_KEYS[action];
    for (const key of Object.keys(args)) {
        if (!ALL_ARG_KEYS.includes(key)) {
            throw invalid(`unknown argument "${sliceCharsSafe(redactSecrets(key), 64)}" is not supported for omnara_skills.`);
        }
        if (allowed.includes(key))
            continue;
        if (args[key] !== undefined) {
            throw invalid(`"${key}" is not supported for action "${action}".`);
        }
    }
}
/** Validate a skill ID without echoing the rejected value. */
function requireSkillId(value, action) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid(`skillId is required for ${action} and must be a non-empty skl_... ID from action list or list_project.`);
    }
    if (!SKILL_ID_PATTERN.test(value)) {
        throw invalid(`skillId must be a skl_... ID from action list or list_project; the provided value is not a valid ID.`);
    }
    return value;
}
function parseNameFilter(value, action) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw invalid(`name filter must be a non-empty string when provided for action ${action}.`);
    }
    const trimmed = value.trim();
    if (Array.from(trimmed).length > MAX_NAME_FILTER_CHARS) {
        throw invalid(`name filter must be at most ${MAX_NAME_FILTER_CHARS} characters.`);
    }
    if (CONTROL_CHARS_PATTERN.test(trimmed)) {
        throw invalid('name filter must not contain control characters.');
    }
    if (QUOTE_PATTERN.test(trimmed)) {
        throw invalid('name filter must be an unquoted glob without quote characters.');
    }
    return trimmed;
}
function parseOwnerFilter(ownerKindValue, ownerProjectIdValue, action) {
    let ownerKind;
    if (ownerKindValue !== undefined) {
        if (typeof ownerKindValue !== 'string' ||
            !OWNER_KINDS.includes(ownerKindValue)) {
            throw invalid('ownerKind must be one of org, project, or user.');
        }
        ownerKind = ownerKindValue;
    }
    let ownerProjectId;
    if (ownerProjectIdValue !== undefined) {
        if (ownerKind !== 'project') {
            throw invalid('ownerProjectId is only valid when ownerKind is "project".');
        }
        if (typeof ownerProjectIdValue !== 'string' || !PROJECT_ID_PATTERN.test(ownerProjectIdValue)) {
            throw invalid('ownerProjectId must be a proj_... ID from omnara_list_projects; the provided value is not a valid ID.');
        }
        ownerProjectId = ownerProjectIdValue;
    }
    // The org skill list needs owner_project_id whenever owner_kind is project;
    // listProjectAvailableSkills is already project-scoped by its path and has
    // no owner_project_id query field, so it only validates the optional ID.
    if (action === 'list' && ownerKind === 'project' && ownerProjectId === undefined) {
        throw invalid('ownerProjectId is required when ownerKind is "project".');
    }
    return {
        ...(ownerKind !== undefined ? { ownerKind } : {}),
        ...(ownerProjectId !== undefined ? { ownerProjectId } : {}),
    };
}
function parseAvailabilitySource(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string' ||
        !AVAILABILITY_SOURCES.includes(value)) {
        throw invalid('availabilitySource must be "direct" or "grant".');
    }
    return value;
}
function parseSort(value, action) {
    if (value === undefined)
        return undefined;
    const allowed = action === 'list_grants' ? GRANT_SORTS : RESOURCE_SORTS;
    if (typeof value !== 'string' || !allowed.includes(value)) {
        throw action === 'list_grants'
            ? invalid('sort for action list_grants must be one of name, -name, created_at, or -created_at.')
            : invalid(`sort must be one of ${RESOURCE_SORTS.join(', ')}.`);
    }
    return value;
}
function finiteInteger(value) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}
function nonNegativeInteger(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.trunc(value)
        : 0;
}
function stringOrEmpty(value) {
    return redactSecrets(typeof value === 'string' ? value : '');
}
function boundedText(value, maxBytes) {
    const text = typeof value === 'string' ? value : '';
    return truncateToBytes(redactSecrets(text), maxBytes).text;
}
function mapOwner(raw) {
    if (!isRecord(raw))
        return undefined;
    if (raw.kind === 'org')
        return { kind: 'org' };
    if (raw.kind === 'project') {
        return {
            kind: 'project',
            ...(typeof raw.project_id === 'string'
                ? { projectId: redactSecrets(raw.project_id) }
                : {}),
        };
    }
    if (raw.kind === 'user') {
        return {
            kind: 'user',
            ...(typeof raw.user_id === 'string' ? { userId: redactSecrets(raw.user_id) } : {}),
        };
    }
    return undefined;
}
function mapSkillSummary(raw, maxEventTextBytes) {
    const source = isRecord(raw) ? raw : {};
    const owner = mapOwner(source.owner);
    return {
        skillId: stringOrEmpty(source.id),
        name: stringOrEmpty(source.name),
        description: boundedText(source.description, maxEventTextBytes),
        revision: finiteInteger(source.revision),
        revisionId: stringOrEmpty(source.revision_id),
        ...(owner !== undefined ? { owner } : {}),
        createdAt: stringOrEmpty(source.created_at),
        updatedAt: stringOrEmpty(source.updated_at),
    };
}
function mapSkillDetail(raw, maxEventTextBytes) {
    const source = isRecord(raw) ? raw : {};
    const summary = mapSkillSummary(source, maxEventTextBytes);
    const detail = { ...summary };
    if (typeof source.skill_md === 'string') {
        const bounded = truncateToBytes(redactSecrets(source.skill_md), maxEventTextBytes);
        detail.skillMd = bounded.text;
        if (bounded.truncated)
            detail.skillMdTruncated = true;
    }
    if (Array.isArray(source.files)) {
        const files = source.files.slice(0, MAX_SKILL_FILES).map((entry) => {
            const record = isRecord(entry) ? entry : {};
            return {
                path: typeof record.path === 'string'
                    ? sliceCharsSafe(redactSecrets(record.path), MAX_SKILL_FILE_PATH_CHARS)
                    : '',
                size: nonNegativeInteger(record.size),
            };
        });
        detail.files = files;
        if (source.files.length > MAX_SKILL_FILES)
            detail.filesTruncated = true;
    }
    return detail;
}
function mapAvailability(raw) {
    if (isRecord(raw) && raw.source === 'grant') {
        return {
            source: 'grant',
            grantId: redactSecrets(typeof raw.grant_id === 'string' ? raw.grant_id : ''),
        };
    }
    return { source: 'direct' };
}
function mapProjectSkillItem(raw, resolvedProjectId, maxEventTextBytes) {
    const source = isRecord(raw) ? raw : {};
    return {
        skill: mapSkillSummary(source.skill, maxEventTextBytes),
        projectId: typeof source.project_id === 'string' && source.project_id.length > 0
            ? redactSecrets(source.project_id)
            : redactSecrets(resolvedProjectId),
        availability: mapAvailability(source.availability),
    };
}
function mapSkillGrantItem(raw) {
    const source = isRecord(raw) ? raw : {};
    const grant = isRecord(source.grant) ? source.grant : {};
    const targetProject = isRecord(source.target_project) ? source.target_project : undefined;
    const targetProjectId = typeof grant.target_project_id === 'string' && grant.target_project_id.length > 0
        ? redactSecrets(grant.target_project_id)
        : typeof targetProject?.id === 'string'
            ? redactSecrets(targetProject.id)
            : '';
    const targetProjectName = targetProject !== undefined && typeof targetProject.name === 'string'
        ? sliceCharsSafe(redactSecrets(targetProject.name), MAX_TARGET_PROJECT_NAME_CHARS)
        : undefined;
    return {
        grantId: stringOrEmpty(grant.id),
        skillId: stringOrEmpty(grant.skill_id),
        targetProjectId,
        ...(targetProjectName !== undefined ? { targetProjectName } : {}),
        createdAt: stringOrEmpty(grant.created_at),
    };
}
function skillSummaryOutputSchema(required = true) {
    return {
        type: 'object',
        additionalProperties: false,
        ...(required ? { required: true } : {}),
        properties: {
            skillId: { type: 'string', required: true },
            name: { type: 'string', required: true },
            description: { type: 'string', required: true },
            revision: { type: 'integer', required: true },
            revisionId: { type: 'string', required: true },
            owner: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    kind: { type: 'string', enum: OWNER_KINDS, required: true },
                    projectId: { type: 'string' },
                    userId: { type: 'string' },
                },
            },
            createdAt: { type: 'string', required: true },
            updatedAt: { type: 'string', required: true },
        },
    };
}
function skillDetailOutputSchema() {
    const summary = skillSummaryOutputSchema(true);
    return {
        ...summary,
        properties: {
            ...summary.properties,
            skillMd: { type: 'string' },
            skillMdTruncated: { type: 'boolean' },
            files: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        path: { type: 'string', required: true },
                        size: { type: 'integer', required: true },
                    },
                },
            },
            filesTruncated: { type: 'boolean' },
        },
    };
}
function outputBase(action) {
    return {
        action: { type: 'string', const: action, required: true },
        orgId: { type: 'string', required: true },
    };
}
function renderOwner(owner) {
    if (owner === undefined)
        return 'owner unknown';
    if (owner.kind === 'org')
        return 'owner org';
    if (owner.kind === 'project')
        return `owner project ${owner.projectId ?? 'unknown'}`;
    return `owner user ${owner.userId ?? 'unknown'}`;
}
function renderSkillDetail(skill) {
    const lines = [
        `Skill ${skill.name} (${skill.skillId}):`,
        `Revision: ${skill.revision} (${skill.revisionId})`,
        renderOwner(skill.owner),
        `Description: ${skill.description}`,
    ];
    if (skill.files !== undefined) {
        lines.push(`Files: ${skill.files.length}${skill.filesTruncated === true ? ' (truncated)' : ''}`);
    }
    if (skill.skillMd !== undefined) {
        lines.push(`Skill MD${skill.skillMdTruncated === true ? ' (truncated)' : ''}: ${skill.skillMd}`);
    }
    return lines;
}
function renderSkills(value, maxChars) {
    let lines;
    switch (value.action) {
        case 'list': {
            lines = [`Skills in org ${value.orgId} (${value.items.length}):`];
            if (value.items.length === 0)
                lines.push('No skills found.');
            for (const item of value.items) {
                lines.push(`- ${item.name} (${item.skillId}) — rev ${item.revision}, ${renderOwner(item.owner)}`);
            }
            if (value.nextCursor !== null) {
                lines.push(moreResultsLine('omnara_skills', value.nextCursor));
            }
            break;
        }
        case 'list_project': {
            lines = [`Project-available skills in project ${value.projectId} (${value.items.length}):`];
            if (value.items.length === 0)
                lines.push('No skills available in this project.');
            for (const item of value.items) {
                const source = item.availability.source === 'grant'
                    ? `grant ${item.availability.grantId ?? 'unknown'}`
                    : 'direct';
                lines.push(`- ${item.skill.name} (${item.skill.skillId}) — ${source}, ${renderOwner(item.skill.owner)}`);
            }
            if (value.nextCursor !== null) {
                lines.push(moreResultsLine('omnara_skills', value.nextCursor));
            }
            break;
        }
        case 'get':
            lines = renderSkillDetail(value.skill);
            break;
        case 'list_grants': {
            lines = [`Grants for skill ${value.skillId} (${value.items.length}):`];
            if (value.items.length === 0)
                lines.push('No grants found.');
            for (const item of value.items) {
                const target = item.targetProjectName !== undefined
                    ? `${item.targetProjectId} (${item.targetProjectName})`
                    : item.targetProjectId;
                lines.push(`- ${item.grantId} → ${target} created ${item.createdAt}`);
            }
            if (value.nextCursor !== null) {
                lines.push(moreResultsLine('omnara_skills', value.nextCursor));
            }
            break;
        }
    }
    return renderTextBlock(lines.join('\n'), maxChars);
}
/** Register the read-only omnara_skills tool and return its disposer. */
export function registerSkillTools(ctx, config, service) {
    const skillsTool = defineTool({
        name: 'omnara_skills',
        ...presentersFor('omnara_skills', config.maxRenderTextChars),
        description: "Read-only Omnara skills: list org skills, list_project project-available skills (direct/grant), get one skill with a bounded/redacted skill_md preview and files metadata, or list_grants. No skill CRUD or archive bytes; zero local filesystem I/O.",
        parameters: {
            action: {
                type: 'string',
                enum: SKILL_ACTIONS,
                required: true,
                description: "list, list_project (project-available skills), get (by skillId), or list_grants (read-only).",
            },
            orgId: {
                type: 'string',
                description: "Org ID (org_...). Overrides /omnara use session default and defaultOrgId; else session/configured default or only visible org.",
            },
            projectId: {
                type: 'string',
                description: "Project ID (proj_...). Overrides /omnara use session default and defaultProjectId; list via omnara_list_projects.",
            },
            skillId: {
                type: 'string',
                description: "Skill ID (skl_...) for get/list_grants; from action list or list_project; rejected on list/list_project.",
            },
            name: {
                type: 'string',
                description: "Optional case-insensitive name glob (* and ?) for list/list_project/list_grants; rejected on get.",
            },
            ownerKind: {
                type: 'string',
                enum: OWNER_KINDS,
                description: "list/list_project only: filter by owner kind org, project, or user; rejected on get/list_grants.",
            },
            ownerProjectId: {
                type: 'string',
                description: "list/list_project only: owning project ID (proj_...) required when ownerKind is project; rejected otherwise.",
            },
            availabilitySource: {
                type: 'string',
                enum: AVAILABILITY_SOURCES,
                description: "list_project only: availability filter direct or grant; rejected on other actions.",
            },
            sort: {
                type: 'string',
                enum: RESOURCE_SORTS,
                description: "list/list_project: sort order (- prefix descending); list_grants: name/-name/created_at/-created_at; rejected on get.",
            },
            limit: {
                type: 'integer',
                description: '1-100, default 50.',
            },
            cursor: {
                type: 'string',
                description: 'Cursor from nextCursor.',
            },
        },
        timeoutMs: READ_TIMEOUT_MS,
        isConcurrencySafe: () => true,
        output: {
            schema: {
                oneOf: [
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('list'),
                            items: {
                                type: 'array',
                                required: true,
                                items: skillSummaryOutputSchema(false),
                            },
                            nextCursor: { ...nullableStringSchema(), required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('list_project'),
                            projectId: { type: 'string', required: true },
                            items: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        skill: skillSummaryOutputSchema(true),
                                        projectId: { type: 'string', required: true },
                                        availability: {
                                            type: 'object',
                                            additionalProperties: false,
                                            required: true,
                                            properties: {
                                                source: {
                                                    type: 'string',
                                                    enum: AVAILABILITY_SOURCES,
                                                    required: true,
                                                },
                                                grantId: { type: 'string' },
                                            },
                                        },
                                    },
                                },
                            },
                            nextCursor: { ...nullableStringSchema(), required: true },
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('get'),
                            skill: skillDetailOutputSchema(),
                        },
                    },
                    {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            ...outputBase('list_grants'),
                            skillId: { type: 'string', required: true },
                            items: {
                                type: 'array',
                                required: true,
                                items: {
                                    type: 'object',
                                    additionalProperties: false,
                                    properties: {
                                        grantId: { type: 'string', required: true },
                                        skillId: { type: 'string', required: true },
                                        targetProjectId: { type: 'string', required: true },
                                        targetProjectName: { type: 'string' },
                                        createdAt: { type: 'string', required: true },
                                    },
                                },
                            },
                            nextCursor: { ...nullableStringSchema(), required: true },
                        },
                    },
                ],
            },
            render(_args, value) {
                return renderSkills(value, config.maxRenderTextChars);
            },
        },
        async execute(args, exec) {
            try {
                assertNotAborted(exec.signal);
                validateScopeArgs(args);
                const rawArgs = args;
                const action = parseAction(args.action);
                rejectIrrelevantArgs(rawArgs, action);
                const signal = exec.signal !== undefined ? { signal: exec.signal } : {};
                if (action === 'list') {
                    const nameFilter = parseNameFilter(args.name, action);
                    const owner = parseOwnerFilter(args.ownerKind, args.ownerProjectId, action);
                    const sort = parseSort(args.sort, action);
                    const cursor = parseCursor(args.cursor);
                    const limit = parsePageLimit(args.limit);
                    const client = await service.resolveClient(ctx);
                    const orgId = await resolveOrgId({
                        client,
                        config,
                        session: service.getSessionScope(),
                        ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                    });
                    const response = await omnaraSdk.listSkills({
                        client,
                        path: { orgID: orgId },
                        query: {
                            ...paginationQuery(cursor, limit),
                            ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                            ...(owner.ownerKind !== undefined ? { owner_kind: owner.ownerKind } : {}),
                            ...(owner.ownerProjectId !== undefined
                                ? { owner_project_id: owner.ownerProjectId }
                                : {}),
                            ...(sort !== undefined ? { sort: sort } : {}),
                        },
                        ...signal,
                    });
                    const data = response.data;
                    const result = {
                        action: 'list',
                        orgId: redactSecrets(orgId),
                        items: Array.isArray(data?.data)
                            ? data.data.map((item) => mapSkillSummary(item, config.maxEventTextBytes))
                            : [],
                        nextCursor: nextCursorOf(data?.next_cursor),
                    };
                    return redactDeep(result);
                }
                if (action === 'list_project') {
                    const nameFilter = parseNameFilter(args.name, action);
                    const owner = parseOwnerFilter(args.ownerKind, args.ownerProjectId, action);
                    const availabilitySource = parseAvailabilitySource(args.availabilitySource);
                    const sort = parseSort(args.sort, action);
                    const cursor = parseCursor(args.cursor);
                    const limit = parsePageLimit(args.limit);
                    const client = await service.resolveClient(ctx);
                    const { orgId, projectId } = await resolveScope(client, config, args, exec.signal, service.getSessionScope());
                    const response = await omnaraSdk.listProjectAvailableSkills({
                        client,
                        path: { orgID: orgId, projectID: projectId },
                        query: {
                            ...paginationQuery(cursor, limit),
                            ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                            ...(owner.ownerKind !== undefined ? { owner_kind: owner.ownerKind } : {}),
                            ...(availabilitySource !== undefined
                                ? { availability_source: availabilitySource }
                                : {}),
                            ...(sort !== undefined ? { sort: sort } : {}),
                        },
                        ...signal,
                    });
                    const data = response.data;
                    const result = {
                        action: 'list_project',
                        orgId: redactSecrets(orgId),
                        projectId: redactSecrets(projectId),
                        items: Array.isArray(data?.data)
                            ? data.data.map((item) => mapProjectSkillItem(item, projectId, config.maxEventTextBytes))
                            : [],
                        nextCursor: nextCursorOf(data?.next_cursor),
                    };
                    return redactDeep(result);
                }
                if (action === 'get') {
                    const skillId = requireSkillId(args.skillId, action);
                    const client = await service.resolveClient(ctx);
                    const orgId = await resolveOrgId({
                        client,
                        config,
                        session: service.getSessionScope(),
                        ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                        ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                    });
                    const response = await omnaraSdk.getSkill({
                        client,
                        path: { orgID: orgId, skillID: skillId },
                        ...signal,
                    });
                    const result = {
                        action: 'get',
                        orgId: redactSecrets(orgId),
                        skill: mapSkillDetail(response.data, config.maxEventTextBytes),
                    };
                    return redactDeep(result);
                }
                const skillId = requireSkillId(args.skillId, action);
                const nameFilter = parseNameFilter(args.name, action);
                const sort = parseSort(args.sort, action);
                const cursor = parseCursor(args.cursor);
                const limit = parsePageLimit(args.limit);
                const client = await service.resolveClient(ctx);
                const orgId = await resolveOrgId({
                    client,
                    config,
                    session: service.getSessionScope(),
                    ...(args.orgId !== undefined ? { orgId: args.orgId } : {}),
                    ...(exec.signal !== undefined ? { signal: exec.signal } : {}),
                });
                const response = await omnaraSdk.listSkillGrants({
                    client,
                    path: { orgID: orgId, skillID: skillId },
                    query: {
                        ...paginationQuery(cursor, limit),
                        ...(nameFilter !== undefined ? { name: nameFilter } : {}),
                        ...(sort !== undefined ? { sort: sort } : {}),
                    },
                    ...signal,
                });
                const data = response.data;
                const result = {
                    action: 'list_grants',
                    orgId: redactSecrets(orgId),
                    skillId: redactSecrets(skillId),
                    items: Array.isArray(data?.data) ? data.data.map(mapSkillGrantItem) : [],
                    nextCursor: nextCursorOf(data?.next_cursor),
                };
                return redactDeep(result);
            }
            catch (error) {
                if (error instanceof Error && error.name === 'AbortError')
                    throw error;
                throw normalizeToolError(error);
            }
        },
    });
    return ctx.tools.register(skillsTool);
}
//# sourceMappingURL=skills.js.map