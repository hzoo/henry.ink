import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import type { ComponentChildren, ComponentProps, JSX, Ref } from "preact";
import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { useMutation } from "@tanstack/react-query";

import { ReplyInput } from "@/src/components/post/ReplyInput";
import { ReaderIcon } from "@/src/components/ReaderIcon";

import { atCuteState, type AtCuteState } from "@/src/lib/oauth";
import { formatCount } from "@/src/lib/utils/count";
import { sentDraft } from "@/src/lib/drafts";
import { submitReply } from "@/src/lib/postActions";

import { useLike } from "@/src/hooks/useLike";
import { useRepost } from "@/src/hooks/useRepost";
import { getPost } from "@/src/lib/utils/postUrls";

interface CompactPostActionsProps {
	post: AppBskyFeedDefs.PostView;
	children?: ComponentChildren;
}

interface ReplyMutationVariables {
	text: string;
}

interface ReplyMutationResult {
	success: boolean;
}

export function CompactPostActions({ post, children }: CompactPostActionsProps) {
	const did = atCuteState.value?.session.info.sub ?? null;
	return <PostActions key={`${did}:${post.uri}`} post={post}>{children}</PostActions>;
}

interface ActionProps extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "name" | "icon"> {
	name: string;
	icon: ComponentProps<typeof ReaderIcon>["name"];
	count: number;
	on?: boolean;
	signedOutHref?: string;
	buttonRef?: Ref<HTMLButtonElement>;
	className: string;
}

function Action({ name, icon, count, on, signedOutHref, buttonRef, className, ...button }: ActionProps) {
	const content = <>
		<ReaderIcon name={icon} class={on ? "[&_path]:fill-current" : ""} />
		{count > 0 && <span className="tabular-nums">{formatCount(count)}</span>}
	</>;
	const layout = `flex min-h-10 min-w-10 items-center gap-1.5 rounded focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ink-accent)] ${className}`;
	if (signedOutHref) {
		const label = `${name} on Bluesky${count ? `, ${formatCount(count)}` : ""}`;
		return <a href={signedOutHref} target="_blank" rel="noopener noreferrer" aria-label={label} title={`${name} on Bluesky`}
			onClick={event => event.stopPropagation()} className={layout}>{content}</a>;
	}
	return <button {...button} ref={buttonRef} type="button" aria-label={name} title={name}
		className={`${layout} disabled:opacity-50 disabled:cursor-not-allowed`}>{content}</button>;
}

function PostActions({ post, children }: CompactPostActionsProps) {
	const isReplying = useSignal(false);
	const actionError = useSignal<string | null>(null);
	const replyButtonRef = useRef<HTMLButtonElement>(null);

	const state = atCuteState.value;
	const isLoggedIn = !!state?.session;

	const displayedReplyCount = post.replyCount ?? 0;

	const onErrorCallback = (error: Error) => {
		actionError.value = error.message;
	};

	const {
		liked,
		likeCount,
		toggleLike,
		isPending: isLikePending,
	} = useLike({
		post,
		options: { onError: onErrorCallback },
	});
	const {
		reposted,
		repostCount,
		toggleRepost,
		isPending: isRepostPending,
	} = useRepost({
		post,
		options: { onError: onErrorCallback },
	});

	const replyMutation = useMutation<
		ReplyMutationResult,
		Error,
		ReplyMutationVariables
	>({
		mutationFn: async (variables: ReplyMutationVariables) => {
			actionError.value = null;
			const currentState = atCuteState.peek();
			if (!currentState?.session) {
				throw new Error("You must be logged in to reply.");
			}
			await submitReply(post, variables.text, currentState as AtCuteState);
			return { success: true };
		},
		onSuccess: (_, { text }) => {
			sentDraft(post.uri, null, text);
			handleCancelReply();
		},
		onError: (err: Error) => {
			actionError.value = err.message;
		},
	});

	const submitError = replyMutation.error ? "Your reply couldn’t be sent. Try again." : null;

	const handleReplyClick = (e: MouseEvent) => {
		e.stopPropagation();
		isReplying.value = !isReplying.value;
		if (replyMutation.error) replyMutation.reset();
		actionError.value = null;
	};

	const handleCancelReply = () => {
		isReplying.value = false;
		if (replyMutation.error) replyMutation.reset();
		actionError.value = null;
		window.requestAnimationFrame(() => replyButtonRef.current?.focus({ preventScroll: true }));
	};

	const handleSubmitReply = async (text: string) => {
		try {
			await replyMutation.mutateAsync({ text });
		} catch {
			// error is handled by replyMutation.error and displayed in ReplyInput
		}
	};

	const handleLikeClick = (e: MouseEvent) => {
		e.stopPropagation();
		if (isLikePending) return;
		actionError.value = null;
		toggleLike();
	};

	const handleRepostClick = (e: MouseEvent) => {
		e.stopPropagation();
		if (isRepostPending) return;
		actionError.value = null;
		toggleRepost();
	};

	const handleClearSubmitError = () => {
		replyMutation.reset();
		actionError.value = null;
	};

	return (
		<div>
			<div className="flex flex-wrap items-center gap-x-3 text-xs text-[var(--ink-muted)]">
				<Action
					buttonRef={replyButtonRef}
					name="Reply"
					icon="comment"
					count={displayedReplyCount}
					signedOutHref={isLoggedIn ? undefined : getPost(post.uri)}
					onClick={handleReplyClick}
					className="hover:text-[var(--ink-text)]"
					aria-expanded={isReplying.value}
					disabled={replyMutation.isPending}
				/>
				<Action
					name="Repost"
					icon="repost"
					count={repostCount ?? 0}
					signedOutHref={isLoggedIn ? undefined : getPost(post.uri)}
					onClick={handleRepostClick}
					className={`${reposted ? "text-[var(--ink-accent)]" : "hover:text-[var(--ink-text)]"} ${isRepostPending ? "opacity-75" : ""}`}
					aria-pressed={reposted}
					disabled={isRepostPending}
				/>
				<Action
					name="Like"
					icon="heart"
					on={liked}
					count={likeCount ?? 0}
					signedOutHref={isLoggedIn ? undefined : getPost(post.uri)}
					onClick={handleLikeClick}
					className={`${liked ? "text-[var(--ink-accent)]" : "hover:text-[var(--ink-text)]"} ${isLikePending ? "opacity-75" : ""}`}
					aria-pressed={liked}
					disabled={isLikePending}
				/>
				{children}
			</div>
			{isLoggedIn && isReplying.value && (
				<ReplyInput
					postUri={post.uri}
					onCancel={handleCancelReply}
					onSubmit={handleSubmitReply}
					isSubmitting={replyMutation.isPending}
					submitError={submitError}
					onClearError={handleClearSubmitError}
				/>
			)}
			{actionError.value && !submitError && (
				<p role="alert" className="text-[var(--ink-danger)] text-xs mt-1">That didn’t go through. Try again.</p>
			)}
		</div>
	);
}
