import type { Context } from '@deepseek-ai/cordis';
import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands';
import type { Config } from './config.js';
import type { OmnaraService } from './service.js';
export declare const OMNARA_COMMAND_NAME = "omnara";
export type OmnaraSubcommandParamKind = 'positional' | 'flag';
export type OmnaraSubcommandParamType = 'string' | 'enum' | 'glob' | 'cursor' | 'boolean' | 'id' | 'session' | 'subcommand';
export interface OmnaraSubcommandParamSpec {
    readonly kind: OmnaraSubcommandParamKind;
    readonly name: string;
    readonly type: OmnaraSubcommandParamType;
    readonly takesValue: boolean;
    readonly required: boolean;
    readonly values?: readonly string[];
    readonly defaultValue?: string | boolean;
    readonly placeholder?: string;
    readonly description: string;
}
export interface OmnaraSubcommandContext {
    readonly authCtx: Pick<Context, 'credentials'>;
    readonly config: Config;
    readonly service: OmnaraService;
    readonly invocation: CommandInvocation;
    readonly args: readonly string[];
}
export type OmnaraSubcommandHandler = (context: OmnaraSubcommandContext) => Promise<CommandResult> | CommandResult;
export interface OmnaraSubcommandSpec {
    readonly name: string;
    readonly usage: string;
    readonly summary: string;
    readonly params: readonly OmnaraSubcommandParamSpec[];
    readonly note?: string;
    readonly handler: OmnaraSubcommandHandler;
}
export declare const OMNARA_AGENTS_STATE_VALUES: readonly ["running", "idle", "waiting_on_interaction", "archived"];
export type OmnaraAgentsState = (typeof OMNARA_AGENTS_STATE_VALUES)[number];
export declare const OMNARA_AGENTS_USAGE = "agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]";
export declare const OMNARA_AGENTS_FLAGS_USAGE = "--subagents --archived --state <enum> --name <glob> --cursor <c>";
export declare const OMNARA_AGENTS_PARAMS: readonly [{
    readonly flag: "--subagents";
    readonly takesValue: false;
    readonly valueKind: "none";
    readonly description: "include subagents alongside top-level agents";
}, {
    readonly flag: "--archived";
    readonly takesValue: false;
    readonly valueKind: "none";
    readonly description: "include archived agents";
}, {
    readonly flag: "--state";
    readonly takesValue: true;
    readonly valueKind: "enum";
    readonly values: readonly ["running", "idle", "waiting_on_interaction", "archived"];
    readonly description: "filter by activity state (archived includes archived rows even without --archived)";
}, {
    readonly flag: "--name";
    readonly takesValue: true;
    readonly valueKind: "glob";
    readonly description: "single-token case-insensitive name glob (*, ?, \\ escapes; unquoted)";
}, {
    readonly flag: "--cursor";
    readonly takesValue: true;
    readonly valueKind: "cursor";
    readonly description: "opaque next_cursor from a previous result";
}];
export declare const OMNARA_AGENTS_COMMAND: {
    readonly subcommand: "agents";
    readonly usage: "agents [--subagents] [--archived] [--state <enum>] [--name <glob>] [--cursor <c>]";
    readonly flagsUsage: "--subagents --archived --state <enum> --name <glob> --cursor <c>";
    readonly params: readonly [{
        readonly flag: "--subagents";
        readonly takesValue: false;
        readonly valueKind: "none";
        readonly description: "include subagents alongside top-level agents";
    }, {
        readonly flag: "--archived";
        readonly takesValue: false;
        readonly valueKind: "none";
        readonly description: "include archived agents";
    }, {
        readonly flag: "--state";
        readonly takesValue: true;
        readonly valueKind: "enum";
        readonly values: readonly ["running", "idle", "waiting_on_interaction", "archived"];
        readonly description: "filter by activity state (archived includes archived rows even without --archived)";
    }, {
        readonly flag: "--name";
        readonly takesValue: true;
        readonly valueKind: "glob";
        readonly description: "single-token case-insensitive name glob (*, ?, \\ escapes; unquoted)";
    }, {
        readonly flag: "--cursor";
        readonly takesValue: true;
        readonly valueKind: "cursor";
        readonly description: "opaque next_cursor from a previous result";
    }];
};
export interface AgentsCommandArgs {
    subagents: boolean;
    archived: boolean;
    state?: OmnaraAgentsState;
    name?: string;
    cursor?: string;
}
export type ParseAgentsArgsResult = {
    ok: true;
    args: AgentsCommandArgs;
} | {
    ok: false;
    message: string;
};
export declare function isValidAgentsCursor(value: string): boolean;
export declare function parseAgentsArgs(args: readonly string[]): ParseAgentsArgsResult;
export declare function buildAgentsListQuery(args: AgentsCommandArgs): {
    limit: number;
    include_subagents: boolean;
    include_archived: boolean;
    activity_state?: OmnaraAgentsState;
    name?: string;
    cursor?: string;
};
export declare function formatAgentsNextPageHint(args: AgentsCommandArgs, nextCursor: string): string;
export declare const OMNARA_INTERACTIONS_STATE_VALUES: readonly ["open", "resolved", "canceled"];
export type OmnaraInteractionsState = (typeof OMNARA_INTERACTIONS_STATE_VALUES)[number];
export declare const OMNARA_INTERACTIONS_DEFAULT_STATE: OmnaraInteractionsState;
export declare const OMNARA_INTERACTIONS_USAGE = "interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]";
export declare const OMNARA_INTERACTIONS_FLAGS_USAGE = "--state <open|resolved|canceled> --cursor <c>";
export declare const OMNARA_INTERACTIONS_PARAMS: readonly [{
    readonly flag: "--state";
    readonly takesValue: true;
    readonly valueKind: "enum";
    readonly values: readonly ["open", "resolved", "canceled"];
    readonly description: "filter interactions by state (default: open)";
}, {
    readonly flag: "--cursor";
    readonly takesValue: true;
    readonly valueKind: "cursor";
    readonly description: "opaque next_cursor from a previous result";
}];
export declare const OMNARA_INTERACTIONS_COMMAND: {
    readonly subcommand: "interactions";
    readonly usage: "interactions [agentId] [--state <open|resolved|canceled>] [--cursor <c>]";
    readonly flagsUsage: "--state <open|resolved|canceled> --cursor <c>";
    readonly params: readonly [{
        readonly flag: "--state";
        readonly takesValue: true;
        readonly valueKind: "enum";
        readonly values: readonly ["open", "resolved", "canceled"];
        readonly description: "filter interactions by state (default: open)";
    }, {
        readonly flag: "--cursor";
        readonly takesValue: true;
        readonly valueKind: "cursor";
        readonly description: "opaque next_cursor from a previous result";
    }];
};
export interface InteractionsCommandArgs {
    agentId?: string;
    state: OmnaraInteractionsState;
    cursor?: string;
}
export type ParseInteractionsArgsResult = {
    ok: true;
    args: InteractionsCommandArgs;
} | {
    ok: false;
    message: string;
};
export declare function parseInteractionsArgs(args: readonly string[]): ParseInteractionsArgsResult;
export declare function buildAgentInteractionsQuery(args: InteractionsCommandArgs): {
    state: OmnaraInteractionsState;
    include_subagents: true;
    limit: number;
    cursor?: string;
};
export declare function buildProjectInteractionsQuery(args: InteractionsCommandArgs): {
    limit: number;
    cursor?: string;
};
export declare function formatInteractionsNextPageHint(args: InteractionsCommandArgs, nextCursor: string): string;
/** Render the phone-friendly plain-text `/omnara` help from registry specs. */
export declare function renderOmnaraHelp(specs?: readonly OmnaraSubcommandSpec[]): string;
/** Render the detailed `/omnara help <command>` block for one registry spec. */
export declare function renderOmnaraSubcommandHelp(spec: OmnaraSubcommandSpec): string;
export declare const OMNARA_SUBCOMMANDS: readonly OmnaraSubcommandSpec[];
export declare const OMNARA_COMMAND_USAGE: string;
/**
 * Build the human-facing `/omnara` command definition. Commands run in the UI
 * command plane and never reach the model, so they add zero model tokens.
 */
export declare function buildOmnaraCommand(authCtx: Pick<Context, 'credentials'>, config: Config, service: OmnaraService): CommandDefinition;
/** Register the global `/omnara` command and return its disposer. */
export declare function registerOmnaraCommand(commandsCtx: Pick<Context, 'commands'>, authCtx: Pick<Context, 'credentials'>, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=commands.d.ts.map