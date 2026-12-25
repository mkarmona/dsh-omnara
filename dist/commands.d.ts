import type { Context } from '@deepseek-ai/cordis';
import type { CommandDefinition } from '@deepseek-ai/dsh-commands';
import type { Config } from './config.js';
import type { OmnaraService } from './service.js';
export declare const OMNARA_COMMAND_NAME = "omnara";
export declare const OMNARA_COMMAND_USAGE: string;
/**
 * Build the human-facing `/omnara` command definition. Commands run in the UI
 * command plane and never reach the model, so they add zero model tokens.
 */
export declare function buildOmnaraCommand(authCtx: Pick<Context, 'credentials'>, config: Config, service: OmnaraService): CommandDefinition;
/** Register the global `/omnara` command and return its disposer. */
export declare function registerOmnaraCommand(commandsCtx: Pick<Context, 'commands'>, authCtx: Pick<Context, 'credentials'>, config: Config, service: OmnaraService): () => void;
//# sourceMappingURL=commands.d.ts.map