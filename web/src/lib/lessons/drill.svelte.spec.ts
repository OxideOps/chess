import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { drills, initChess } from '#lib/chess/wasm.ts';
import type { OpponentLike, Search } from '#lib/engine/opponent.svelte.ts';
import { DrillSession } from './drill.svelte';
import { completed } from './progress';

/** An opponent that answers with the searches it is given, and records what it was asked. */
function scripted(...replies: (Search | string | null)[]) {
	const asked: string[][] = [];
	const opponent: OpponentLike = {
		search: async (_fen, moves) => {
			asked.push([...moves]);
			const reply = replies.shift();
			if (reply === undefined || reply === null) return null;
			return typeof reply === 'string' ? { best: reply, score: null, pv: [reply] } : reply;
		},
		dispose: () => {}
	};
	return { asked, opponent };
}

const drill = (id: string) => drills().find((d) => d.id === id)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(() => initChess());
beforeEach(() => localStorage.clear());

describe('DrillSession', () => {
	it('wins the back-rank mate in one and remembers it', async () => {
		const { asked, opponent } = scripted();
		const s = new DrillSession(drill('back-rank-mate'), opponent);
		await s.start();
		expect(s.status).toEqual({ state: 'going', moves_left: 1 });
		expect(s.canMove).toBe(true);
		expect(s.tryMove('a1', 'a8')).toBe('ok');
		expect(s.status).toEqual({ state: 'won', reason: 'Checkmate!' });
		expect(asked).toEqual([[]]); // sized up the start; no reply needed after mate
		expect(completed().has('back-rank-mate')).toBe(true);
		expect(s.tryMove('a8', 'b8')).toBe('illegal');
		s.dispose();
	});

	it('lets the engine move first when the student defends, and answers each move', async () => {
		const { asked, opponent } = scripted('e4d4', 'd4c4');
		const s = new DrillSession(drill('hold-the-draw'), opponent);
		await s.start();
		expect(asked).toEqual([[]]);
		expect(s.game.view.moves.map((m) => m.uci)).toEqual(['e4d4']);
		expect(s.status).toEqual({ state: 'going', moves_left: 20 });

		expect(s.tryMove('e6', 'd6')).toBe('ok');
		expect(s.thinking).toBe(true);
		expect(s.canMove).toBe(false);
		await settle();
		expect(asked[1]).toEqual(['e4d4', 'e6d6']);
		expect(s.game.view.moves.map((m) => m.uci)).toEqual(['e4d4', 'e6d6', 'd4c4']);
		expect(s.status).toEqual({ state: 'going', moves_left: 19 });
		expect(completed().size).toBe(0);
		s.dispose();
	});

	it('loses on a wasted move, restarts cleanly, and reports an engine failure', async () => {
		const { opponent } = scripted(); // no replies: the engine "fails"
		const s = new DrillSession(drill('back-rank-mate'), opponent);
		await s.start();
		s.tryMove('a1', 'a7');
		expect(s.status.state).toBe('lost');
		await s.restart();
		expect(s.status).toEqual({ state: 'going', moves_left: 1 });
		expect(s.game.view.plyCount).toBe(0);

		const two = new DrillSession(drill('two-rooks'), opponent);
		await two.start();
		two.tryMove('a1', 'a5');
		await settle();
		expect(two.error).toBe('The engine could not move.');
		two.dispose();
		s.dispose();
	});

	it('judges material won on the last move once the engine has answered it', async () => {
		// Sizing up the start, then the replies to Ne7+ and Nxc6.
		const { asked, opponent } = scripted(null, 'g8f8', 'b7c6');
		const s = new DrillSession(drill('knight-fork'), opponent);
		await s.start();
		expect(s.status).toEqual({ state: 'going', moves_left: 2 });
		s.tryMove('d5', 'e7');
		await settle();
		expect(s.status).toEqual({ state: 'going', moves_left: 1 });
		s.tryMove('e7', 'c6');
		// The queen is taken, but the drill waits for the recapture before judging it.
		expect(s.status).toEqual({ state: 'going', moves_left: 0 });
		expect(s.canMove).toBe(false);
		await settle();
		expect(asked.at(-1)).toEqual(['d5e7', 'g8f8', 'e7c6']);
		expect(s.status).toEqual({
			state: 'won',
			reason: "You're 6 points up on the start: a won game."
		});
		expect(completed().has('knight-fork')).toBe(true);
		s.dispose();
	});

	it('spots a move that throws the win away, and names the better one', async () => {
		const mate = (n: number) => ({ kind: 'mate' as const, value: n });
		const { opponent } = scripted(
			// The start: White (the student) mates in 8, starting with Qe2.
			{ best: 'h2e2', score: mate(8), pv: ['h2e2', 'd5d4', 'e1d2'] },
			// After Qe5+?? the engine (Black) sees a dead draw, and takes the queen.
			{ best: 'd5e5', score: { kind: 'cp', value: 0 }, pv: ['d5e5'] }
		);
		const s = new DrillSession(drill('queen-mate'), opponent);
		await s.start();
		expect(s.thinking).toBe(false);
		expect(s.mistake).toBeNull();

		s.tryMove('h2', 'e5');
		await settle();
		expect(s.mistake).toEqual({
			fen: drill('queen-mate').fen,
			played: 'h2e5',
			playedSan: 'Qe5+',
			better: ['h2e2', 'd5d4', 'e1d2'],
			betterSan: '1. Qe2',
			before: mate(8),
			after: { kind: 'cp', value: 0 },
			reply: ['d5e5']
		});
		// The engine took the queen: no mating material left.
		expect(s.status.state).toBe('lost');
		await s.restart();
		expect(s.mistake).toBeNull();
		s.dispose();
	});

	it("doesn't flag a slower win, and flags a move that loses the drill outright", async () => {
		const mate = (n: number) => ({ kind: 'mate' as const, value: n });
		const slower = scripted(
			{ best: 'h2e2', score: mate(8), pv: ['h2e2', 'd5d4'] },
			// After Qh5+ the engine still sees mate against it, just later.
			{ best: 'd5d4', score: mate(-10), pv: ['d5d4', 'h5g4'] }
		);
		const s = new DrillSession(drill('queen-mate'), slower.opponent);
		await s.start();
		s.tryMove('h2', 'h5');
		await settle();
		expect(s.mistake).toBeNull();
		expect(s.status.state).toBe('going');
		s.dispose();

		// Wasting the one move of the mate-in-one ends the drill: that's a mistake too.
		const fatal = scripted({ best: 'a1a8', score: mate(1), pv: ['a1a8'] });
		const one = new DrillSession(drill('back-rank-mate'), fatal.opponent);
		await one.start();
		one.tryMove('a1', 'a7');
		expect(one.status.state).toBe('lost');
		expect(one.mistake).toMatchObject({
			playedSan: 'Ra7',
			betterSan: '1. Ra8#',
			after: null,
			reply: []
		});
		one.dispose();
	});
});
