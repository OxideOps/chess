<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { session } from '#lib/auth/session.svelte.ts';
	import { withNext } from '#lib/auth/next.ts';
	import { Coach, MIN_DEPTH } from '#lib/coach/coach.svelte.ts';
	import { Prober } from '#lib/coach/probe.ts';
	import CoachAnswer, { type Arrow } from '#lib/components/CoachAnswer.svelte';
	import CoachFollowUps from '#lib/components/CoachFollowUps.svelte';
	import type { GameStore } from '#lib/chess/game.svelte.ts';
	import type { Analyser } from '#lib/engine/analysis.svelte.ts';

	// "Explain this position": the coach talks through the engine's lines.
	// Moves in the answer preview as an arrow (`onpreview`) and, clicked, play
	// their line from the explained position as a variation. The answer stays
	// up while the board is on such a line, with a way back. Hidden when the
	// server has no coach.
	interface Props {
		game: GameStore;
		analyser: Analyser;
		onpreview?: (arrow: Arrow | null) => void;
	}
	let { game, analyser, onpreview }: Props = $props();

	const coach = new Coach();
	onMount(() => {
		void coach.load();
	});
	// Stockfish for moves a follow-up asks about (its own engine, on first use).
	const prober = new Prober();
	onDestroy(() => prober.dispose());

	const fen = $derived(game.view.fen);
	const lastMove = $derived(
		game.view.cursor > 0 ? game.view.moves[game.view.cursor - 1].san : null
	);
	// Lines about this position, deep enough to say something.
	const ready = $derived(
		analyser.fen === fen && analyser.lines.length > 0 && (analyser.depth ?? 0) >= MIN_DEPTH
	);
	const answer = $derived(coach.key === fen ? coach.answer : coach.answerFor(fen));
	const busy = $derived(coach.busy && coach.key === fen);
	const error = $derived(coach.key === fen ? coach.error : null);
	const here = $derived(page.url.pathname);

	/** The explained position a move from its answer was played from. */
	let origin = $state<{ fen: string; node: number } | null>(null);
	const away = $derived(!answer && origin ? coach.answerFor(origin.fen) : null);

	function play(path: string[]) {
		const from = answer ? { fen, node: game.view.node } : origin;
		if (!from) return;
		game.goToNode(from.node);
		for (const uci of path) {
			if (game.playHereUci(uci) !== 'ok') break;
		}
		origin = from;
	}

	function back() {
		if (origin) game.goToNode(origin.node);
	}
</script>

{#if coach.available}
	<section class="coach" aria-label="Coach">
		{#if answer}
			<CoachAnswer {answer} testid="coach-text" {onpreview} onplay={play} />
			{#if answer.thread}
				<CoachFollowUps {coach} key={fen} probe={prober.probe} {onpreview} onplay={play} />
			{/if}
		{:else if !session.registered}
			<p class="hint">
				The coach explains positions in plain language.
				<a href={withNext(resolve('/signup'), here)}>Sign up</a> or
				<a href={withNext(resolve('/login'), here)}>log in</a> to ask it.
			</p>
		{:else}
			<button
				type="button"
				disabled={!ready || busy}
				onclick={() => coach.explain(fen, lastMove, analyser.lines)}
			>
				{busy ? 'The coach is thinking…' : 'Explain this position'}
			</button>
			{#if !ready && !busy}
				<p class="hint">Available once the engine has looked a little deeper.</p>
			{/if}
		{/if}
		{#if away}
			<div class="away" data-testid="coach-away">
				<button type="button" class="back" onclick={back}>↩ Back to the explained position</button>
				<CoachAnswer answer={away} testid="coach-away-text" {onpreview} onplay={play} />
				{#if away.thread && origin}
					<CoachFollowUps {coach} key={origin.fen} probe={prober.probe} {onpreview} onplay={play} />
				{/if}
			</div>
		{/if}
		{#if error}
			<p class="error" role="alert">{error}</p>
		{/if}
	</section>
{/if}

<style>
	.coach {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.6rem 0.8rem;
		background: var(--panel);
		border: 1px solid var(--panel-border);
		border-radius: var(--radius-sm);
	}

	.away {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--panel-border);
		color: var(--text-muted);
	}

	.back {
		align-self: flex-start;
		border-color: var(--panel-border);
		background: none;
		color: var(--text);
	}

	.hint {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--type-sm);
	}

	.hint a {
		color: var(--text);
	}

	.error {
		margin: 0;
		color: var(--danger);
		font-size: var(--type-sm);
	}

	button {
		min-height: var(--tap);
		padding: 0.45rem 0.8rem;
		border: 1px solid var(--accent);
		border-radius: var(--radius-sm);
		background: var(--accent);
		color: var(--on-accent);
		font: inherit;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
