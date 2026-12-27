import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import {
  Navigate,
  NavLink,
  useLocation,
  useNavigate,
  useParams,
  Link,
} from "react-router-dom";
import mark from "../mark.svg?no-inline";
import { QRCodeSVG } from "qrcode.react";
import {
  Copy,
  Star,
  LoaderCircle,
  ArrowLeft,
  CircleUserRound,
  Download,
  Globe2,
  Info,
  Mail,
  Network,
  Palette as PaletteIcon,
  Rss,
  Search,
  ShieldCheck,
  Smartphone,
  Tags,
} from "lucide-react";
import { AppearancePreview } from "../components/AppearancePreview";
import { Illustration } from "../components/Illustration";
import {
  api,
  client,
  handle,
  msg,
  palettes,
  refresh,
  toast,
  ui,
  useAPI,
  useT,
  type ManagedUser,
  type Options,
  type Palette,
  type Profile,
  type Session,
  type Settings,
} from "../api";
import { validateYearRange } from "../lib/catalog";
import {
  MetadataSettings,
  SettingsActions,
} from "../components/MetadataSettings";
import { SearchSettings } from "../components/SearchSettings";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button } from "../components/ui/button";

function Action({
  title,
  confirm,
  run,
  disabled,
}: {
  title: string;
  confirm?: string;
  run: () => Promise<unknown>;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  async function perform() {
    setBusy(true);
    try {
      await run();
      await refresh();
      setOpen(false);
    } catch (error) {
      handle(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        type="button"
        variant={confirm ? "danger" : "outline"}
        disabled={busy || disabled}
        aria-haspopup={confirm ? "dialog" : undefined}
        onClick={() => (confirm ? setOpen(true) : perform())}
      >
        {busy && (
          <LoaderCircle className="animate-spin" size={16} aria-hidden="true" />
        )}
        {title}
      </Button>
      {confirm && (
        <ConfirmDialog
          open={open}
          busy={busy}
          title={title}
          description={confirm}
          confirmLabel={title}
          onClose={() => setOpen(false)}
          onConfirm={perform}
        />
      )}
    </>
  );
}

function Account({ s, profile }: { s: Settings; profile?: Profile }) {
  const t = useT();
  const [busy, set] = useState(false);
  const [error, fail] = useState("");

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    set(true);
    fail("");
    try {
      await api("login", Object.fromEntries(new FormData(e.currentTarget)));
      location.assign("/");
    } catch (err) {
      fail((err as Error).message);
    } finally {
      set(false);
    }
  }

  if (!s.signedIn) {
    return (
      <form onSubmit={login} className="stack panel account-setup">
        <div className="setup-intro">
          <div>
            <h3>{t("Connect Z-Library", "连接 Z-Library")}</h3>
            <p>
              {t(
                "The admin session is active. Use your Z-Library account to search, save and download books.",
                "管理端已登录。连接 Z-Library 账号后，即可搜索、收藏和下载图书。",
              )}
            </p>
          </div>
          <Illustration name="books" />
        </div>
        <label>
          {t("Email", "邮箱")}
          <input
            type="email"
            name="Email"
            required
            spellCheck={false}
            autoComplete="username"
            placeholder="you@example.com"
          />
        </label>
        <label>
          {t("Z-Library password", "Z-Library 密码")}
          <input
            type="password"
            name="Password"
            required
            autoComplete="current-password"
          />
        </label>
        <label>
          {t("Mirror", "镜像域名")}
          <select
            name="Domain"
            autoComplete="off"
            defaultValue={s.options.Domain}
          >
            <option value="">{t("Automatic", "自动发现")}</option>
            {s.domains.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        {error && <p role="alert">{msg(error)}</p>}
        <Button disabled={busy}>
          {busy && (
            <LoaderCircle
              size={17}
              className="animate-spin"
              aria-hidden="true"
            />
          )}
          {t("Connect", "连接账号")}
        </Button>
        <Link className="more" to="/doctor">
          {t("Check mirror availability", "检测可用镜像")}
        </Link>
      </form>
    );
  }

  const used =
    profile?.daily_amount ??
    Math.max(
      0,
      (profile?.daily_allowed ?? 0) - (profile?.daily_remaining ?? 0),
    );
  const allowed = Math.max(1, profile?.daily_allowed ?? 1);
  const pct = profile?.quota_known
    ? Math.min(100, Math.max(0, Math.round((used / allowed) * 100)))
    : 0;

  return (
    <div className="stack">
      <div className="panel flex flex-col gap-4">
        <div className="account-identity">
          <span className="account-mark" aria-hidden="true">
            <CircleUserRound size={25} />
          </span>
          <div>
            <h3>{profile?.name || "Z-Library"}</h3>
            {profile?.email && <small>{profile.email}</small>}
          </div>
        </div>
        {profile?.quota_known && (
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-[var(--muted)]">
                {t("Daily downloads", "今日下载额度")}
              </span>
              <span className="tabular font-semibold text-[var(--text)]">
                {t(
                  `${profile.daily_remaining} left (${used} / ${profile.daily_allowed} used)`,
                  `剩余 ${profile.daily_remaining}（已用 ${used} / ${profile.daily_allowed}）`,
                )}
              </span>
            </div>
            <div className="quota-bar" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        <dl className="account-facts">
          {[
            [t("Mirror", "当前镜像"), s.domain],
            [t("Kindle email", "Kindle 邮箱"), profile?.kindle_email],
            [
              t("Plan", "账号等级"),
              profile?.premium === undefined
                ? ""
                : profile.premium
                  ? "Premium"
                  : t("Standard", "标准账号"),
            ],
            [
              t("Email confirmed", "邮箱已验证"),
              profile?.confirmed === undefined
                ? ""
                : profile.confirmed
                  ? t("Yes", "是")
                  : t("No", "否"),
            ],
            [
              t("Donation", "捐赠状态"),
              profile?.donations_active === undefined
                ? ""
                : profile.donations_active
                  ? t("Active", "有效")
                  : t("Inactive", "未激活"),
            ],
            [t("Donation expires", "捐赠有效期"), profile?.donations_expire],
          ].map(
            ([k, v]) =>
              v && (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd className="tabular">{v}</dd>
                </div>
              ),
          )}
        </dl>
      </div>

      <Action
        title={t("Disconnect Z-Library", "退出 Z-Library")}
        confirm={t(
          "This disconnects the library account for everyone using this server, including the CLI if it shares the same data directory. Saved files stay on the server.",
          "这会断开此服务器的图书账号。共用数据目录的命令行客户端也会退出登录，已保存的文件会保留。",
        )}
        run={async () => {
          await api("logout", {});
          location.assign("/");
        }}
      />
    </div>
  );
}

function Security() {
  const t = useT();
  const session = useAPI<Session>("session");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const user = session.data?.user;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = e.currentTarget;
    setSaving(true);
    setError("");
    try {
      await api("session/password", Object.fromEntries(new FormData(f)));
      f.reset();
      await refresh();
      toast(t("Password updated", "密码已更新"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="panel stack" onSubmit={submit}>
      {user && (
        <p className="settings-hint">
          {t("Signed in as", "当前用户")}{" "}
          <strong className="break-all">{user.username}</strong> ·{" "}
          {user.role === "admin" ? t("Admin", "管理员") : t("Member", "成员")}
        </p>
      )}
      <label>
        {t("Current password", "当前密码")}
        <input
          name="Current"
          type="password"
          aria-invalid={error === "invalid_login"}
          aria-describedby={
            error === "invalid_login" ? "password-error" : undefined
          }
          required
          autoComplete="current-password"
        />
      </label>
      <label>
        {t("New password", "新密码")}
        <input
          name="Password"
          type="password"
          aria-invalid={error === "password_length"}
          aria-describedby={
            error === "password_length" ? "password-error" : "password-hint"
          }
          required
          minLength={12}
          autoComplete="new-password"
        />
      </label>
      <small id="password-hint">
        {t(
          "Use at least 12 characters. Changing your password signs out other devices.",
          "请使用至少 12 个字符。修改密码后，其他设备将退出登录。",
        )}
      </small>
      {error && (
        <p role="alert" id="password-error">
          {error === "invalid_login"
            ? t("Check your current password.", "请检查当前密码。")
            : msg(error)}
        </p>
      )}
      <Button disabled={saving}>{t("Change password", "修改密码")}</Button>
      <h3 className="tabular">
        {t("Active sessions", "活跃会话")} · {session.data?.sessions}
      </h3>
      <p>
        {t("Expires", "本次会话失效时间")}{" "}
        {session.data?.expires &&
          new Date(session.data.expires).toLocaleString()}
      </p>
      <Action
        title={t("Sign out other devices", "退出其他设备")}
        confirm={t(
          "Other browsers signed in as this user will need the password again.",
          "该用户在其他浏览器的登录需要使用密码重新登录。",
        )}
        run={() => api("session/revoke", {})}
      />
    </form>
  );
}

function UserRow({ user }: { user: ManagedUser }) {
  const t = useT();
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function reset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError("");
    try {
      await api(
        `users/${user.id}/password`,
        Object.fromEntries(new FormData(form)),
        "POST",
      );
      form.reset();
      setResetting(false);
      await refresh();
      toast(t("Password updated", "密码已更新"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t border-[var(--line)] py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <strong className="break-all">{user.username}</strong>
          <small className="ml-2 text-[var(--muted)]">
            {user.role === "admin"
              ? t("Administrator", "管理员")
              : t("Member", "成员")}
            {" · "}
            {t(
              `${user.sessions} active sessions`,
              `${user.sessions} 个活跃会话`,
            )}
          </small>
          {user.role === "admin" && (
            <small className="ml-2 text-[var(--muted)]">
              · {t("Manage in Security", "请在「安全」中管理")}
            </small>
          )}
        </div>
        {user.role === "member" && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setResetting(!resetting);
                setError("");
              }}
            >
              {resetting
                ? t("Cancel reset", "取消重置")
                : t("Reset password", "重置密码")}
            </Button>
            <Action
              title={t("Remove user", "移除用户")}
              confirm={t(
                `Remove ${user.username}? Their saved Kindle settings are deleted and their sessions end. Saved books on the server stay.`,
                `移除 ${user.username}？其保存的 Kindle 配置会被删除，登录会话会结束。服务器已保存的图书会保留。`,
              )}
              run={async () => {
                await api(`users/${user.id}`, undefined, "DELETE");
                toast(t("User removed", "用户已移除"));
              }}
            />
          </div>
        )}
      </div>
      {resetting && (
        <form className="stack" onSubmit={reset}>
          <label>
            {t("New password", "新密码")}
            <input
              name="Password"
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
            />
            <small>
              {t(
                "Use at least 12 characters. Their other sessions will end.",
                "请使用至少 12 个字符。该用户的其他会话将结束。",
              )}
            </small>
          </label>
          {error && <p role="alert">{msg(error)}</p>}
          <div>
            <Button disabled={busy}>
              {busy
                ? t("Saving…", "正在保存…")
                : t("Save password", "保存密码")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Users() {
  const t = useT();
  const users = useAPI<ManagedUser[]>("users");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError("");
    try {
      await api("users", Object.fromEntries(new FormData(form)), "POST");
      form.reset();
      await refresh();
      toast(t("User added", "用户已添加"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <form className="panel stack" onSubmit={add}>
        <div>
          <h3>{t("Add a user", "添加用户")}</h3>
          <p className="settings-hint">
            {t(
              "Each user signs in with their own password and saves their own Kindle email and SMTP settings.",
              "每位用户使用自己的密码登录，并保存自己的 Kindle 邮箱和 SMTP 配置。",
            )}
          </p>
        </div>
        <label>
          {t("Username", "用户名")}
          <input
            name="Username"
            required
            maxLength={64}
            spellCheck={false}
            autoComplete="off"
            placeholder={t(
              "reader or reader@example.com",
              "reader 或 reader@example.com",
            )}
          />
        </label>
        <label>
          {t("Temporary password", "临时密码")}
          <input
            name="Password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
          />
          <small>
            {t(
              "Use at least 12 characters. Share it with the user privately.",
              "请使用至少 12 个字符，并私下告知用户。",
            )}
          </small>
        </label>
        {error && <p role="alert">{msg(error)}</p>}
        <Button disabled={busy}>
          {busy ? t("Adding…", "正在添加…") : t("Add user", "添加用户")}
        </Button>
      </form>
      <div className="panel stack">
        <h3>{t("Users", "用户")}</h3>
        {users.error && <p role="alert">{msg(users.error.message)}</p>}
        {users.data?.map((user) => (
          <UserRow key={user.id} user={user} />
        ))}
      </div>
    </div>
  );
}

function WeRead({ connected }: { connected: boolean }) {
  const t = useT();
  const [url, setURL] = useState("");
  const [otp, setOTP] = useState<string | null>(null);
  const [incorrect, setIncorrect] = useState(false);
  const [confirming, setConfirming] = useState(false);

  function reset() {
    setURL("");
    setOTP(null);
    setIncorrect(false);
  }

  async function confirmLogin() {
    setConfirming(true);
    try {
      const result = await api<true | { needsCode: true; incorrect?: boolean }>(
        "weread/confirm",
        otp === null ? {} : { otp: otp.trim() },
      );
      if (result === true) {
        reset();
      } else {
        setOTP("");
        setIncorrect(!!result.incorrect);
      }
    } catch (error) {
      reset();
      throw error;
    } finally {
      setConfirming(false);
    }
  }

  return (
    <>
      {connected ? (
        <Action
          title={t("Disconnect WeRead", "退出微信读书")}
          confirm={t(
            "To send another book you’ll need to scan the sign-in code again.",
            "下次发送图书前需要重新扫码授权。",
          )}
          run={() => api("weread/logout", {})}
        />
      ) : (
        <>
          <Action
            title={t("Get login QR code", "获取登录二维码")}
            disabled={confirming}
            run={async () => {
              reset();
              setURL((await api<{ url: string }>("weread/start", {})).url);
            }}
          />
          {url && (
            <>
              <div className="w-fit rounded-xl bg-white p-3">
                <QRCodeSVG
                  value={url}
                  marginSize={2}
                  title={t("WeRead authorization", "微信读书授权")}
                />
              </div>
              <p>
                {t(
                  "Scan in WeChat, then confirm on your phone.",
                  "请使用微信扫码并在手机确认。",
                )}
              </p>
              {otp !== null && (
                <label>
                  {t("Verification code on your phone", "手机上显示的验证码")}
                  <input
                    type="password"
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    value={otp}
                    disabled={confirming}
                    aria-invalid={incorrect}
                    onChange={(event) => {
                      setIncorrect(false);
                      setOTP(event.target.value);
                    }}
                  />
                </label>
              )}
              {incorrect && (
                <p role="alert">
                  {t("Incorrect code. Try again.", "验证码错误，请重新输入。")}
                </p>
              )}
              <Action
                title={t("Finish authorization", "完成授权")}
                disabled={otp !== null && !otp.trim()}
                run={confirmLogin}
              />
            </>
          )}
        </>
      )}
    </>
  );
}

export default function Preferences({
  s,
  profile,
}: {
  s: Settings;
  profile?: Profile;
}) {
  const { tab } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const resume = ui((state) => state.resume);
  const t = useT();
  const allTabs: Record<string, [string, typeof Search]> = {
    account: [t("Account", "账号"), CircleUserRound],
    users: [t("Users", "用户"), CircleUserRound],
    appearance: [t("Appearance", "外观"), PaletteIcon],
    security: [t("Security", "安全"), ShieldCheck],
    search: [t("Search", "搜索"), Search],
    download: [t("Download", "下载"), Download],
    metadata: [t("Metadata", "元数据"), Tags],
    kindle: ["Kindle", Mail],
    weread: [t("WeRead", "微信读书"), Smartphone],
    opds: ["OPDS", Rss],
    domain: [t("Domain", "域名"), Globe2],
    network: [t("Network", "网络"), Network],
    about: [t("About", "关于"), Info],
  };
  const memberTabs = [
    "appearance",
    "security",
    "search",
    "download",
    "kindle",
    "about",
  ];
  const tabs: Record<string, [string, typeof Search]> = {};
  for (const [key, entry] of Object.entries(allTabs)) {
    if (s.isAdmin || memberTabs.includes(key)) tabs[key] = entry;
  }
  const settingsHome = s.isAdmin ? "/settings/account" : "/settings/kindle";
  if (!tab || !Object.hasOwn(tabs, tab)) {
    return <Navigate to={settingsHome} replace />;
  }
  return (
    <div className="preferences">
      <div className="settings-index">
        <h1>{t("Settings", "设置")}</h1>
        <select
          className="phone settings-select"
          name="section"
          autoComplete="off"
          aria-label={t("Settings sections", "设置分组")}
          value={tab}
          onChange={(e) => navigate("/settings/" + e.target.value)}
        >
          {Object.entries(tabs).map(([key, [title]]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
        <nav
          className="desktop"
          aria-label={t("Settings sections", "设置分组")}
        >
          {Object.entries(tabs).map(([key, [title, Icon]]) => (
            <NavLink
              key={key}
              to={"/settings/" + key}
              data-group-start={
                ["search", "kindle", "domain"].includes(key) || undefined
              }
            >
              <Icon size={16} aria-hidden="true" />
              {title}
            </NavLink>
          ))}
        </nav>
      </div>
      <section>
        <div className="settings-title">
          <h2>{tabs[tab][0]}</h2>
          {location.state?.fromBook && resume && (
            <Button
              variant="outline"
              title={resume.book.name}
              onClick={() => navigate(-1)}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {t("Back to book", "返回图书")}
            </Button>
          )}
        </div>
        {tab === "account" ? (
          <Account s={s} profile={profile} />
        ) : tab === "users" ? (
          <Users />
        ) : tab === "metadata" ? (
          <MetadataSettings />
        ) : tab === "kindle" && s.kindleEnv ? (
          <EnvironmentKindle s={s} />
        ) : tab === "security" ? (
          <Security />
        ) : tab === "about" ? (
          <div className="panel about-project">
            <div className="account-identity">
              <svg
                width="46"
                height="46"
                viewBox="0 0 40 40"
                aria-hidden="true"
              >
                <use href={mark + "#logo"} />
              </svg>
              <div>
                <h3 translate="no">zlib</h3>
                <small>
                  {t("Version", "版本")} {s.version || "dev"}
                </small>
              </div>
            </div>
            <Button
              asChild
              variant="outline"
              className="min-h-11 max-[480px]:w-full"
            >
              <a
                href="https://github.com/heartleo/zlib"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Star size={16} aria-hidden="true" />
                {t("Star on GitHub", "在 GitHub 上加星")}
              </a>
            </Button>
          </div>
        ) : (
          <Editor
            s={s}
            key={tab + JSON.stringify({ ...s.options, Theme: undefined })}
            tab={tab}
          />
        )}
      </section>
    </div>
  );
}

function EnvironmentKindle({ s }: { s: Settings }) {
  const t = useT();
  const k = s.options.Kindle;
  const security = s.kindleEnv?.security;
  const [to, setTo] = useState(k.to);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setTo(k.to), [k.to]);
  const fields = [
    [t("Sender", "发件邮箱"), k.from.trim(), "ZLIB_KINDLE_FROM"],
    [t("SMTP host", "SMTP 服务器"), k.smtp_host.trim(), "ZLIB_SMTP_HOST"],
    [
      t("Port", "端口"),
      k.smtp_port > 0 && k.smtp_port <= 65535 ? String(k.smtp_port) : "",
      "ZLIB_SMTP_PORT",
    ],
    [
      t("SMTP encryption", "SMTP 加密方式"),
      security === "tls" || security === "starttls"
        ? security.toUpperCase()
        : "",
      "ZLIB_SMTP_SECURITY",
    ],
    [
      t("SMTP password", "SMTP 密码"),
      s.configured.SMTP ? t("Configured", "已配置") : "",
      "ZLIB_SMTP_PWD",
    ],
  ];

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(
        "settings",
        {
          Options: {
            ...s.options,
            Kindle: { ...k, to: to.trim() },
          },
        },
        "PUT",
      );
      await refresh();
      toast(t("Settings saved", "已保存"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="panel stack">
      <div className="account-identity">
        <span className="account-mark">
          <Mail size={22} aria-hidden="true" />
        </span>
        <div>
          <h3>
            {s.kindleEnv?.ready
              ? t("Ready to send", "已配置 Kindle 推送")
              : t("Check your Kindle settings", "请检查 Kindle 配置")}
          </h3>
          <p className="settings-hint">
            {t("Managed by the server environment", "由服务器环境变量管理")}
          </p>
        </div>
      </div>
      <form className="stack" onSubmit={save}>
        <label>
          {t("Kindle email", "Kindle 邮箱")}
          <input
            name="KindleTo"
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={to}
            placeholder="reader@kindle.com"
            onChange={(e) => {
              setTo(e.target.value);
              setError("");
            }}
          />
          <small>
            {t(
              "Saved for your account. Leave blank to use the server default, if one is set.",
              "仅保存到你的账号。留空则使用服务器默认值（如有）。",
            )}
          </small>
        </label>
        {error && <p role="alert">{msg(error)}</p>}
        <div>
          <Button disabled={saving || to.trim() === k.to.trim()}>
            {saving
              ? t("Saving…", "正在保存…")
              : t("Save Kindle email", "保存 Kindle 邮箱")}
          </Button>
        </div>
      </form>
      <dl className="account-facts">
        {fields.map(([label, value, name]) => (
          <div key={name}>
            <dt>{label}</dt>
            <dd className="min-w-0 break-all">
              {value || (
                <span className="text-[var(--warning)]">
                  {t("Check", "请检查")} <code>{name}</code>
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="settings-hint">
        {t(
          "The server shares the sender and SMTP connection with every user. Edit its .env or kindle.json and restart to change those values. Add the sender to your approved list on Amazon.",
          "服务器为所有用户共用发件邮箱和 SMTP 连接。修改服务器的 .env 或 kindle.json 并重启后生效。发送前请在亚马逊将发件邮箱加入认可列表。",
        )}
      </p>
    </div>
  );
}

function settingsHint(tab: string, t: ReturnType<typeof useT>) {
  switch (tab) {
    case "domain":
      return t(
        "Choose a trusted HTTPS mirror or use automatic discovery.",
        "请选择受信任的 HTTPS 镜像或使用自动发现。",
      );
    case "network":
    case "weread":
      return t(
        "Check the proxy URL, including its scheme and port.",
        "请检查代理地址，包括协议和端口。",
      );
    case "download":
      return t(
        "Use a relative folder without hidden directories and check the file name pattern.",
        "请输入不含隐藏目录的相对路径，并检查文件命名规则。",
      );
    case "kindle":
      return t(
        "Enter both email addresses, the SMTP host and port.",
        "请填写收件邮箱、发件邮箱、SMTP 服务器和端口。",
      );
    case "opds":
      return t(
        "Check the reader credentials and enter the public address without a path.",
        "请检查阅读器用户名和密码，外部访问地址请勿包含路径。",
      );
    default:
      return msg("invalid_settings");
  }
}

function PalettePicker({
  value,
  onChange,
}: {
  value: Palette;
  onChange: (palette: Palette) => void;
}) {
  const t = useT();
  const labels = {
    teal: t("Teal", "青绿"),
    indigo: t("Indigo", "靛蓝"),
    amber: t("Amber", "暖琥珀"),
    rose: t("Rose", "玫瑰"),
  };
  return (
    <label>
      {t("Palette", "配色")}
      <span className="palette-picker">
        <span className="palette-swatch" aria-hidden="true" />
        <select
          name="Palette"
          value={value}
          onChange={(e) => onChange(e.target.value as Palette)}
        >
          {palettes.map((p) => (
            <option value={p} key={p} data-palette={p}>
              {labels[p]}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}

function Preset({
  label,
  name,
  choices,
  value,
  onChange,
  customLabel,
  placeholder,
  type = "text",
}: {
  label: string;
  name: string;
  choices: string[][];
  value: string;
  onChange: (value: string) => void;
  customLabel: string;
  placeholder: string;
  type?: "text" | "url" | "number";
}) {
  const t = useT();
  const [custom, setCustom] = useState(
    () => !choices.some(([key]) => key === value),
  );
  const [draft, setDraft] = useState(custom ? value : "");
  return (
    <div className="grid min-w-0 gap-3">
      <label>
        {label}
        <select
          name={name}
          value={custom ? "custom" : value}
          onChange={(e) => {
            const next = e.target.value;
            setCustom(next === "custom");
            onChange(next === "custom" ? draft : next);
          }}
        >
          {choices.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
          <option value="custom">{t("Custom…", "自定义…")}</option>
        </select>
      </label>
      {custom && (
        <label>
          {customLabel}
          <input
            type={type}
            required
            name={name + "Custom"}
            spellCheck={false}
            autoComplete="off"
            min={type === "number" ? 1 : undefined}
            max={type === "number" ? 65535 : undefined}
            value={draft}
            placeholder={placeholder}
            onChange={(e) => {
              setDraft(e.target.value);
              onChange(e.target.value);
            }}
          />
        </label>
      )}
    </div>
  );
}

function Editor({ tab, s }: { tab: string; s: Settings }) {
  const t = useT();
  const mirror = new URLSearchParams(location.search).get("mirror");
  const previewTheme = ui((state) => state.previewTheme);
  const writing = ui((state) => state.writingPreferences);
  const [draft, set] = useState<Options>({
    ...s.options,
    Domain: tab === "domain" && mirror ? mirror : s.options.Domain,
  });
  // A quick toolbar change commits only the mode, even with edits in progress.
  const o = { ...draft, Theme: previewTheme ?? s.options.Theme };
  useLayoutEffect(() => {
    if (tab !== "appearance") return;
    return () =>
      ui.setState({ previewPalette: undefined, previewTheme: undefined });
  }, [tab]);
  const [secrets, update] = useState<Record<string, string>>({});
  const [proxyChoice, setProxyChoice] = useState<Settings["proxySource"]>();
  const proxySource = proxyChoice ?? s.proxySource;
  const proxyChanged = proxySource !== s.proxySource;
  const needsProxy =
    proxySource === "custom" &&
    (proxyChanged || Boolean(secrets.Proxy)) &&
    !secrets.Proxy?.trim();
  const [busy, wait] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const dirty =
    proxyChanged ||
    Object.keys(secrets).length > 0 ||
    JSON.stringify(o) !== JSON.stringify(s.options);

  const change = (v: Partial<Options>) => {
    if (v.Theme) ui.setState({ previewTheme: v.Theme });
    if (v.Palette) ui.setState({ previewPalette: v.Palette });
    set({ ...o, ...v });
  };
  const k = o.Kindle;
  const kindle = (v: Partial<Options["Kindle"]>) =>
    change({ Kindle: { ...k, ...v } });

  const secret = (key: string, label: string) => {
    const proxyPicker = key === "Proxy" && s.proxyEnv;
    const configured = proxyPicker
      ? s.proxySource === "custom"
      : s.configured[key];
    return (
      <div className="grid gap-2">
        <label htmlFor={key}>{label}</label>
        <input
          id={key}
          name={key}
          autoComplete={key === "Reader" ? "new-password" : "off"}
          minLength={key === "Reader" ? 12 : undefined}
          required={
            (proxyPicker && !configured) ||
            (key === "Reader" &&
              o.OPDS &&
              (!s.configured.Reader || secrets.Reader === ""))
          }
          type="password"
          value={secrets[key] || ""}
          placeholder={
            configured
              ? t("Configured · Leave blank to keep", "已配置，留空保持不变")
              : t("Not configured", "尚未配置")
          }
          onChange={(e) => {
            const n = { ...secrets };
            if (e.target.value) n[key] = e.target.value;
            else delete n[key];
            update(n);
          }}
        />
        {configured && !proxyPicker && (
          <label className="check">
            <input
              type="checkbox"
              name={`clear-${key}`}
              checked={secrets[key] === ""}
              onChange={(e) => {
                const n = { ...secrets };
                if (e.target.checked) n[key] = "";
                else delete n[key];
                update(n);
              }}
            />
            {t("Clear saved value", "清除已保存的值")}
          </label>
        )}
      </div>
    );
  };

  const choose = (
    label: string,
    key: "Locale" | "View" | "Theme",
    items: string[][],
  ) => (
    <label>
      {label}
      <select
        name={key}
        autoComplete="off"
        value={o[key]}
        disabled={key === "Theme" && writing}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        {items.map(([v, n]) => (
          <option value={v} key={v}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (yearError || needsProxy || writing) return;
    ui.setState({ writingPreferences: true });
    setError("");
    wait(true);
    try {
      const fields: Record<string, string | boolean> = { ...secrets };
      if (proxyChanged && proxySource === "environment")
        fields.UseProxyEnv = true;
      if (proxyChanged && proxySource === "system") fields.Proxy = "";
      await api("settings", { Options: o, ...fields }, "PUT");
      if (proxyChanged || secrets.Proxy !== undefined)
        client.removeQueries({ queryKey: ["doctor"] });
      await refresh();
      setProxyChoice(undefined);
      update({});
      toast(t("Settings saved", "已保存"));
    } catch (err) {
      const code = (err as Error).message;
      setError(code === "invalid_settings" ? settingsHint(tab, t) : msg(code));
    } finally {
      wait(false);
      ui.setState({ writingPreferences: false });
    }
  }

  const addr = (s.options.Origin || location.origin) + "/opds/";

  const yearError =
    tab === "search"
      ? validateYearRange(String(o.FromYear || ""), String(o.ToYear || ""), t)
      : "";

  return (
    <form
      className="panel stack"
      onSubmit={submit}
      onChange={() => setError("")}
      onReset={(event) => {
        event.preventDefault();
        ui.setState({ previewTheme: undefined, previewPalette: undefined });
        set(s.options);
        setProxyChoice(undefined);
        update({});
        setError("");
        // Restore custom inputs and year selectors to their saved modes.
        setRevision((value) => value + 1);
      }}
    >
      {tab === "domain" && (
        <>
          <p className="settings-hint">
            {t(
              "Automatic selects a trusted mirror when you connect. Run diagnostics if searches stop responding.",
              "自动发现会在连接时选择受信任的镜像。搜索无响应时，可以先检测镜像。",
            )}
          </p>
          <Preset
            key={revision}
            label={t("Trusted mirror", "受信任的镜像")}
            name="Domain"
            choices={[
              ["", t("Automatic", "自动发现")],
              ...s.domains.map((domain) => [domain, domain]),
            ]}
            value={o.Domain}
            onChange={(Domain) => change({ Domain })}
            customLabel={t("Trusted HTTPS address", "受信任的 HTTPS 地址")}
            type="url"
            placeholder="https://books.example"
          />

          <Link className="more" to="/doctor">
            {t("Check mirrors", "检测镜像")}
          </Link>
        </>
      )}

      {tab === "network" && (
        <>
          <div className="grid gap-2">
            {s.proxyEnv && (
              <label>
                {t("Z-Library proxy", "Z-Library 代理")}
                <select
                  name="ProxySource"
                  value={proxySource}
                  onChange={(e) => {
                    setProxyChoice(e.target.value as Settings["proxySource"]);
                    update({});
                  }}
                >
                  <option value="environment">
                    {t("Environment", "环境变量")} (ZLIB_PROXY)
                  </option>
                  <option value="custom">
                    {t("Custom proxy", "自定义代理")}
                  </option>
                  <option value="system">
                    {t("System default", "系统默认")}
                  </option>
                </select>
              </label>
            )}
            {(!s.proxyEnv || proxySource === "custom") &&
              secret("Proxy", t("Z-Library proxy URL", "Z-Library 代理地址"))}
            {proxyChanged && s.proxySource === "custom" ? (
              <p className="settings-hint">
                {t(
                  "Saving removes the custom proxy URL.",
                  "保存后将清除自定义代理地址。",
                )}
              </p>
            ) : (
              (!s.proxyEnv || proxySource === "system") && (
                <p className="settings-hint">
                  {t(
                    "System default uses the server’s HTTP_PROXY, HTTPS_PROXY and NO_PROXY settings.",
                    "系统默认使用服务器的 HTTP_PROXY、HTTPS_PROXY 和 NO_PROXY 环境变量。",
                  )}
                </p>
              )
            )}
          </div>
          <label>
            {t("Download retries", "下载重试次数")}
            <select
              name="Retries"
              value={o.Retries}
              onChange={(e) => change({ Retries: Number(e.target.value) })}
            >
              {Array.from({ length: 11 }, (_, i) => (
                <option key={i} value={i}>
                  {i === 0
                    ? t("Never", "不重试")
                    : t(i === 1 ? "Once" : i + " times", i + " 次")}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      {tab === "search" && (
        <SearchSettings
          key={revision}
          o={o}
          change={change}
          yearError={yearError}
        />
      )}

      {tab === "download" && (
        <>
          <p className="settings-hint">
            {t(
              "These options apply to server copies. Downloads to your device use the same filename as the CLI.",
              "以下设置用于服务器副本。下载到本地时，文件名与命令行下载一致。",
            )}
          </p>
          <label>
            {t("Server subfolder", "服务器子目录")}
            <input
              name="Folder"
              autoComplete="off"
              spellCheck={false}
              value={o.Folder}
              placeholder="Books"
              onChange={(e) => change({ Folder: e.target.value })}
            />
            <small>
              {t("Root", "根目录")} · {s.root}
            </small>
          </label>
          <Preset
            key={revision}
            label={t("File name", "文件命名")}
            name="Layout"
            choices={[
              ["", t("Original", "原始文件名")],
              ["title-author", t("Title – Author", "书名 – 作者")],
              ["author-title", t("Author – Title", "作者 – 书名")],
              ["title-paren", t("Title (Author)", "书名（作者）")],
            ]}
            value={o.Layout}
            onChange={(Layout) => change({ Layout })}
            customLabel={t("Custom pattern", "自定义命名规则")}
            placeholder="{title} [{authors}]"
          />
        </>
      )}

      {tab === "kindle" && (
        <>
          <p className="settings-hint">
            {t(
              "Add the sender to your approved email list in Amazon before sending a book.",
              "发送前，请先在亚马逊的个人文档设置中将发件邮箱加入认可列表。",
            )}
          </p>
          <label>
            {t("Kindle email", "Kindle 邮箱")}
            <input
              name="to"
              autoComplete="section-kindle email"
              type="email"
              spellCheck={false}
              value={k.to}
              onChange={(e) => kindle({ to: e.target.value })}
            />
          </label>
          <label>
            {t("Sender", "发件邮箱")}
            <input
              name="from"
              autoComplete="section-sender email"
              type="email"
              spellCheck={false}
              value={k.from}
              onChange={(e) => kindle({ from: e.target.value })}
            />
          </label>
          <label>
            {t("SMTP host", "SMTP 服务器")}
            <input
              name="smtp_host"
              autoComplete="off"
              spellCheck={false}
              value={k.smtp_host}
              onChange={(e) => kindle({ smtp_host: e.target.value })}
            />
          </label>
          <div className="setting-pair">
            <Preset
              key={revision}
              name="smtp_port"
              label={t("Port", "端口")}
              choices={[
                ["", t("Select a port", "请选择端口")],
                ["587", "587"],
                ["465", "465"],
                ["25", "25"],
              ]}
              value={String(k.smtp_port || "")}
              onChange={(port) => kindle({ smtp_port: Number(port) })}
              customLabel={t("Custom port", "自定义端口")}
              type="number"
              placeholder="2525"
            />

            <label>
              {t("SMTP encryption", "SMTP 加密方式")}
              <select
                name="smtp_security"
                autoComplete="off"
                value={k.smtp_security || ""}
                onChange={(e) => kindle({ smtp_security: e.target.value })}
              >
                <option value="">
                  {t("Automatic", "自动")}
                  {k.smtp_port
                    ? k.smtp_port === 465
                      ? " · TLS"
                      : " · STARTTLS"
                    : ""}
                </option>
                <option value="tls">TLS</option>
                <option value="starttls">STARTTLS</option>
              </select>
            </label>
          </div>
          {secret("SMTP", t("SMTP password", "SMTP 密码"))}
        </>
      )}

      {tab === "weread" && (
        <>
          <p className="settings-hint">
            {s.weRead
              ? t(
                  "WeRead is connected. Send a compatible file from book details or your saved copies.",
                  "微信读书已连接。可以从图书详情或已保存副本发送支持的格式。",
                )
              : t(
                  "Authorize this server in WeChat to import books to your WeRead shelf.",
                  "用微信扫码授权此服务器，即可把图书导入微信读书书架。",
                )}
          </p>
          <WeRead connected={s.weRead} />
          {secret("WeReadProxy", t("WeRead proxy URL", "微信读书代理地址"))}
        </>
      )}

      {tab === "opds" && (
        <>
          <p className="settings-hint">
            {t(
              "Browse your library from an OPDS reader. Create separate reader credentials, then save to get the catalog address.",
              "通过支持 OPDS 的阅读器浏览书库。设置独立的阅读器账号和密码，保存后即可获取书库地址。",
            )}
          </p>
          <label className="check">
            <input
              name="OPDS"
              type="checkbox"
              checked={o.OPDS}
              onChange={(e) => change({ OPDS: e.target.checked })}
            />
            {t("Enable OPDS", "启用 OPDS")}
          </label>
          {o.OPDS && (
            <>
              <label>
                {t("Reader username", "阅读器用户名")}
                <input
                  name="User"
                  autoComplete="section-opds username"
                  spellCheck={false}
                  required={o.OPDS}
                  value={o.User}
                  onChange={(e) => change({ User: e.target.value })}
                />
              </label>
              {secret(
                "Reader",
                t(
                  "Reader password · 12+ characters",
                  "阅读器密码 · 至少 12 个字符",
                ),
              )}
              <label>
                {t("Public origin (optional)", "外部访问地址（可选）")}
                <input
                  name="Origin"
                  autoComplete="off"
                  type="url"
                  spellCheck={false}
                  placeholder={location.origin}
                  value={o.Origin}
                  onChange={(e) => change({ Origin: e.target.value })}
                />
              </label>
            </>
          )}
          {o.OPDS && s.options.OPDS && (
            <>
              <div className="w-fit rounded-xl bg-white p-3">
                <QRCodeSVG
                  marginSize={2}
                  value={addr}
                  title={t("OPDS catalog address", "OPDS 书库地址")}
                />
              </div>
              <Button
                variant="outline"
                type="button"
                className="break-all"
                onClick={() =>
                  Promise.resolve()
                    .then(() => navigator.clipboard.writeText(addr))
                    .then(() => toast(t("Copied", "已复制")))
                    .catch(handle)
                }
              >
                <Copy size={16} aria-hidden="true" />
                {addr}
              </Button>
            </>
          )}
        </>
      )}

      {tab === "appearance" && (
        <>
          <AppearancePreview options={o} />
          <div className="setting-pair">
            {choose(t("Theme", "亮暗模式"), "Theme", [
              ["system", t("System", "跟随系统")],
              ["light", t("Light", "浅色")],
              ["dark", t("Dark", "深色")],
            ])}
            <PalettePicker
              value={o.Palette}
              onChange={(palette) => change({ Palette: palette })}
            />
            {choose(t("Language", "语言"), "Locale", [
              ["auto", t("System", "跟随系统")],
              ["en", "English"],
              ["zh", "简体中文"],
            ])}
            {choose(t("View", "视图"), "View", [
              ["grid", t("Grid", "网格")],
              ["list", t("List", "列表")],
            ])}
          </div>
          <small>
            {t(
              "The toolbar switch saves light or dark mode immediately. Select System here to follow your device.",
              "顶栏切换亮暗模式后立即保存。选择「跟随系统」可与设备同步。",
            )}
          </small>
        </>
      )}

      {error && <p role="alert">{error}</p>}
      <SettingsActions
        saving={busy}
        dirty={dirty}
        invalid={!!yearError || needsProxy || writing}
      />
    </form>
  );
}
