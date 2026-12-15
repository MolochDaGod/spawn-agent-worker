// GitHub through the gh CLI and its own sign-in: no token passes through this app.
import { spawn } from "node:child_process";

export function gh(args, ms = 30000) {
  return new Promise((resolve) => {
    const p = spawn("gh", args, { windowsHide: true });
    let out = "", err = "";
    const timer = setTimeout(() => { p.kill(); resolve({ ok: false, err: "gh took too long" }); }, ms);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, err: e.code === "ENOENT" ? "gh isn't installed: https://cli.github.com" : e.message }); });
    p.on("close", (code) => { clearTimeout(timer); resolve(code === 0 ? { ok: true, out } : { ok: false, err: err.trim().split("\n")[0] || `gh exited ${code}` }); });
  });
}
const json = async (args) => { const r = await gh(args); if (!r.ok) throw new Error(r.err); return JSON.parse(r.out || "null"); };

export async function overview() {
  const user = await json(["api", "user"]);
  const [repos, prs, review] = await Promise.all([
    json(["api", "user/repos?sort=pushed&per_page=24&affiliation=owner,collaborator,organization_member"]),
    json(["search", "prs", "--author=@me", "--state=open", "--limit", "20", "--json", "repository,title,number,url,updatedAt,isDraft"]).catch(() => []),
    json(["search", "prs", "--review-requested=@me", "--state=open", "--limit", "20", "--json", "repository,title,number,url,updatedAt"]).catch(() => []),
  ]);
  const top = repos.slice(0, 10);
  const runs = await Promise.all(top.map(async (r) => {
    try {
      const j = await json(["api", `repos/${r.full_name}/actions/runs?per_page=1`]);
      const run = j.workflow_runs && j.workflow_runs[0];
      return run ? { repo: r.full_name, name: run.name, status: run.status, conclusion: run.conclusion, branch: run.head_branch, url: run.html_url, at: run.updated_at } : null;
    } catch { return null; }
  }));
  let projects = [], projectsNote = "";
  const p = await gh(["project", "list", "--owner", user.login, "--format", "json", "--limit", "20"]);
  if (p.ok) projects = (JSON.parse(p.out).projects || []).map((x) => ({ title: x.title, number: x.number, url: x.url, items: x.items?.totalCount, closed: x.closed }));
  else projectsNote = /scope/.test(p.err) ? "GitHub Projects needs one more permission for gh: run  gh auth refresh -s read:project" : p.err;
  return {
    user: { login: user.login, name: user.name, avatar: user.avatar_url, url: user.html_url },
    repos: repos.map((r) => ({ name: r.full_name, url: r.html_url, private: r.private, fork: r.fork, pushed: r.pushed_at, stars: r.stargazers_count, issues: r.open_issues_count, lang: r.language, desc: r.description })),
    prs: prs.map((x) => ({ repo: x.repository?.nameWithOwner, title: x.title, number: x.number, url: x.url, at: x.updatedAt, draft: x.isDraft })),
    review: review.map((x) => ({ repo: x.repository?.nameWithOwner, title: x.title, number: x.number, url: x.url, at: x.updatedAt })),
    runs: runs.filter(Boolean), projects, projectsNote,
  };
}
