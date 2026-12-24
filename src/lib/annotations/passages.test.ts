import { expect, test } from "bun:test";
import { indexPassages, type QuotingPost } from "@/src/lib/annotations/passages";

const find = (article: string, post: string, more: Partial<QuotingPost> = {}) =>
	indexPassages(article)({ text: post, marked: [], titles: [], blurbs: [], ...more }).map(({ start, end }) => article.slice(start, end));

const essay = "The Quiet Garden of Slow Tools by Ada Moss. Tools that wait for us are kinder than tools that hurry us along the way. "
	+ "Nobody remembers the meeting, but everybody remembers who brought the bread that morning. The end.";
const sentence = "Tools that wait for us are kinder than tools that hurry us along the way";

test("finds a pasted sentence through its marks, case, curly quotes and soft hyphens", () => {
	for (const post of [sentence, `“${sentence}”`, `« ${sentence.toUpperCase()} » yes`, `So true: ${sentence} https://example.com/tools-that-wait`])
		expect(find(essay, post)).toEqual([sentence]);
	expect(find(essay.replace("hurry", "hur\u00ADry"), sentence)).toEqual([sentence.replace("hurry", "hur\u00ADry")]);
	expect(find("We don’t know what the river wants from any of us today.", "we don't know what the river wants from any of us")).toEqual(["We don’t know what the river wants from any of us"]);
});

test("joins one passage across a small edit and keeps distant passages apart", () => {
	const other = "Nobody remembers the meeting, but everybody remembers who brought the bread that morning";
	expect(find(essay.replace("Nobody", "Then a week of rain went by. Nobody"), `${sentence} … ${other}`)).toHaveLength(2);
	expect(find("one two three four five six seven eight OR nine ten eleven twelve thirteen fourteen fifteen sixteen",
		"one two three four five six seven eight and nine ten eleven twelve thirteen fourteen fifteen sixteen")).toHaveLength(1);
});

test("a few shared words, an address, or a passage that occurs twice is not a place", () => {
	expect(find(essay, "Tools that wait for us are nice")).toEqual([]);
	expect(find(essay, "https://example.com/tools/that/wait/for/us/are/kinder/than/tools/that/hurry")).toEqual([]);
	expect(find(`${sentence}. ${sentence}.`, sentence)).toEqual([]);
});

test("repeating the title or the link card is not quoting", () => {
	const titles = ["The Quiet Garden of Slow Tools"];
	expect(find(essay, "“The Quiet Garden of Slow Tools” by Ada Moss", { titles, marked: ["The Quiet Garden of Slow Tools"] })).toEqual([]);
	expect(find(essay, "“The Quiet Gardens of Slow Tools”", { titles })).toEqual([]);
	expect(find(essay, sentence, { blurbs: [`${sentence}. Nobody`] })).toEqual([]);
	expect(find(essay, `“${sentence}”`, { blurbs: [`${sentence}. Nobody`] })).toEqual([sentence]);
	expect(find(essay, `The Quiet Garden of Slow Tools. ${sentence}`, { titles })).toEqual([sentence]);
});

test("a short phrase counts only when its author set it apart", () => {
	expect(find(essay, "love “who brought the bread” here")).toEqual(["who brought the bread"]);
	expect(find(essay, "love who brought the bread here")).toEqual([]);
	expect(find(essay, "> the bread", { marked: ["the bread"] })).toEqual(["the bread"]);
});

test("matches Chinese and Japanese, which do not separate words", () => {
	const chinese = "我们生活在一个被屏幕包围的时代，安静的阅读正在变成一种奢侈的事情。";
	expect(find(`开头。${chinese}结尾。`, `说得好：安静的阅读正在变成一种奢侈的事情`)).toEqual(["安静的阅读正在变成一种奢侈的事情"]);
	expect(find("昨日、静かな読書はだんだん贅沢なことになってきたと思う。", "静かな読書はだんだん贅沢なことになってきた 本当に")).toEqual(["静かな読書はだんだん贅沢なことになってきた"]);
	expect(find(chinese, "安静的阅读很好")).toEqual([]);
});
