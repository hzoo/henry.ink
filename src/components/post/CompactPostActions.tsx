import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import type { ComponentProps, JSX, Ref } from "preact";
import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ReplyInput } from "@/src/components/post/ReplyInput";
import { Icon } from "@/src/components/Icon";

import { atCuteState, type AtCuteState } from "@/src/lib/oauth";
import { formatCount } from "@/src/lib/utils/count";
import { submitReply } from "@/src/lib/postActions";
import { getRootPostUri } from "@/src/lib/threadUtils";

import { useLike } from "@/src/hooks/useLike";
import { useRepost } from "@/src/hooks/useRepost";
import { getPost } from "@/src/lib/utils/postUrls";

interface CompactPostActionsProps {
	post: AppBskyFeedDefs.PostView;
}

interface ReplyMutationVariables {
	text: string;
}

interface ReplyMutationResult {
	success: boolean;
}

export function CompactPostActions({ post }: CompactPostActionsProps) {
	const did = atCuteState.value?.session.info.sub ?? null;
	return <PostActions key={`${did}:${post.uri}`} post={post} />;
}

interface ActionProps extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "name" | "icon"> {
	name: string;
	icon: ComponentProps<typeof Icon>["name"];
	count: number;
	signedOutHref?: string;
	buttonRef?: Ref<HTMLButtonElement>;
	className: string;
}

function Action({ name, icon, count, signedOutHref, buttonRef, className, ...button }: ActionProps) {
	const content = <>
		<Icon name={icon} className="w-3.5 h-3.5" />
		<span style={{ visibility: count === 0 ? "hidden" : "visible" }}>{formatCount(count)}</span>
	</>;
	const layout = `flex min-h-10 min-w-10 items-center gap-1 ${className}`;
	if (signedOutHref) {
		const label = `${name} on Bluesky${count ? `, ${formatCount(count)}` : ""}`;
		return <a href={signedOutHref} target="_blank" rel="noopener noreferrer" aria-label={label} title={`${name} on Bluesky`}
			onClick={event => event.stopPropagation()} className={layout}>{content}</a>;
	}
	return <button {...button} ref={buttonRef} type="button" aria-label={name} title={name}
		className={`${layout} disabled:opacity-50 disabled:cursor-not-allowed`}>{content}</button>;
}

function PostActions({ post }: CompactPostActionsProps) {
	const queryClient = useQueryClient();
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
		onSuccess: () => {
			handleCancelReply();
			const rootUriToInvalidate = getRootPostUri(post);
			void queryClient.invalidateQueries({
				queryKey: ["thread", rootUriToInvalidate],
			});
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
		<div className="mt-1">
			<div className="flex justify-between gap-4 text-gray-600 dark:text-gray-400 text-sm">
				<Action
					buttonRef={replyButtonRef}
					name="Reply"
					icon="comment"
					count={displayedReplyCount}
					signedOutHref={isLoggedIn ? undefined : getPost(post.uri)}
					onClick={handleReplyClick}
					className="hover:text-blue-700 dark:hover:text-blue-400"
					aria-expanded={isReplying.value}
					disabled={replyMutation.isPending}
				/>
				<Action
					name="Repost"
					icon="arrowPath"
					count={repostCount ?? 0}
					signedOutHref={isLoggedIn ? undefined : getPost(post.uri)}
					onClick={handleRepostClick}
					className={`${reposted ? "text-green-700 dark:text-green-400" : "hover:text-green-700 dark:hover:text-green-400"} ${isRepostPending ? "opacity-75" : ""}`}
					aria-pressed={reposted}
					disabled={isRepostPending}
				/>
				<Action
					name="Like"
					icon={liked ? "heartFilled" : "heart"}
					count={likeCount ?? 0}
					signedOutHref={isLoggedIn ? undefined : getPost(post.uri)}
					onClick={handleLikeClick}
					className={`${liked ? "text-pink-700 dark:text-pink-400" : "hover:text-pink-700 dark:hover:text-pink-400"} ${isLikePending ? "opacity-75" : ""}`}
					aria-pressed={liked}
					disabled={isLikePending}
				/>
				<div />
			</div>
			{isLoggedIn && isReplying.value && (
				<ReplyInput
					onCancel={handleCancelReply}
					onSubmit={handleSubmitReply}
					isSubmitting={replyMutation.isPending}
					submitError={submitError}
					onClearError={handleClearSubmitError}
				/>
			)}
			{actionError.value && !submitError && (
				<p role="alert" className="text-red-700 dark:text-red-400 text-xs mt-1">That didn’t go through. Try again.</p>
			)}
		</div>
	);
}
