import { render } from "preact";
import { ErrorBoundary, LocationProvider, Router, Route, lazy } from "preact-iso";
import { App } from "@/henry-ink/App";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/src/lib/queryClient";

import "@/henry-ink/styles.css";

const ProfilePage = lazy(() => import("@/henry-ink/components/ProfilePage").then(module => module.ProfilePage));
const Bookmarklet = lazy(() => import("@/henry-ink/routes/tools/bookmarklet"));

const RELOADED_AT = "henry:reloaded-for-new-build";
// A deploy removes the chunks an open page was built with.
window.addEventListener("vite:preloadError", () => {
	if (!navigator.onLine || Array.from(document.querySelectorAll("textarea")).some(field => field.value.trim())) return;
	try {
		if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT)) < 60_000) return;
		sessionStorage.setItem(RELOADED_AT, String(Date.now()));
	} catch { return; }
	location.reload();
});

render(
	<QueryClientProvider client={queryClient}>
		{/* @ts-ignore */}
		<LocationProvider>
			<ErrorBoundary>
				<Router>
					<Route path="/profile/:username" component={ProfilePage} />
					<Route path="/tools/bookmarklet" component={Bookmarklet} />
					<Route path="/:params*" component={App} />
					<Route path="/" component={App} />
				</Router>
			</ErrorBoundary>
		</LocationProvider>
	</QueryClientProvider>,
	document.getElementById("app")!,
);
