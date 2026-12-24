interface Profile {
  displayName?: string;
  handle: string;
  description?: string;
  avatar?: string;
  followersCount?: number;
  followsCount?: number;
  postsCount?: number;
}

interface ProfileHeaderProps {
  profile: Profile;
}

export function ProfileHeader({ profile }: ProfileHeaderProps) {
  return (
    <div className="mb-4 pb-6 border-b border-[var(--ink-rule)]">
      <div className="flex items-start gap-4">
        {profile.avatar ? (
          <img
            src={profile.avatar}
            alt={profile.displayName || profile.handle}
            className="w-20 h-20 shrink-0 rounded-full object-cover bg-[var(--ink-surface)]"
          />
        ) : (
          <div className="w-20 h-20 shrink-0 rounded-full bg-[var(--ink-surface)] flex items-center justify-center">
            <svg className="w-10 h-10 text-[var(--ink-muted)]" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd" />
            </svg>
          </div>
        )}
        <div className="flex-1 min-w-0 break-words">
          <h1 className="text-2xl font-bold text-[var(--ink-text)] mb-1">
            {profile.displayName || profile.handle}
          </h1>
          <p className="text-[var(--ink-muted)] mb-3">
            @{profile.handle}
          </p>
          {profile.description && (
            <p className="text-[var(--ink-text)] mb-3 whitespace-pre-wrap">
              {profile.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--ink-muted)]">
            <span>
              <span className="font-medium text-[var(--ink-text)]">
                {profile.followersCount || 0}
              </span>{" "}
              followers
            </span>
            <span>
              <span className="font-medium text-[var(--ink-text)]">
                {profile.followsCount || 0}
              </span>{" "}
              following
            </span>
            <span>
              <span className="font-medium text-[var(--ink-text)]">
                {profile.postsCount || 0}
              </span>{" "}
              posts
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
