import ValidatedForm from "../shared/ValidatedForm";
import ThemeSwitcher from "../../theme/ThemeSwitcher";
import BrandLogo from "../shared/BrandLogo";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  Award,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  GraduationCap,
  LoaderCircle,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Phone,
  Send,
  X,
} from "lucide-react";
import instance from "../../api/axiosInstance";
import { mediaUrl } from "../../utils/mediaUrl";
import "./public-site.css";

const fallbackImage = "/school-image.png";

const navItems = [
  { label: "Home", path: "" },
  { label: "About", path: "about" },
  { label: "Courses", path: "courses" },
  { label: "News", path: "news" },
  { label: "Events", path: "events" },
  { label: "Achievements", path: "achievements" },
  { label: "Contact", path: "contact" },
];

const inputClasses = "site-input";
const primaryButtonClasses = "site-button site-button-primary";
const secondaryButtonClasses = "site-button site-button-secondary";
const outlineButtonClasses = "site-button site-button-outline";

function updateMeta(name, content, attribute = "name") {
  let element = document.head.querySelector(`meta[${attribute}="${name}"]`);

  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, name);
    document.head.appendChild(element);
  }

  element.setAttribute("content", content || "");
}

function updateLink(rel, href) {
  if (!href) return;

  let element = document.head.querySelector(`link[rel="${rel}"]`);

  if (!element) {
    element = document.createElement("link");
    element.setAttribute("rel", rel);
    document.head.appendChild(element);
  }

  element.setAttribute("href", href);
}

function absoluteUrl(value) {
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;

  return `${window.location.origin}${
    value.startsWith("/") ? value : `/${value}`
  }`;
}

function resolveActionUrl(tenantSlug, url) {
  if (!url) return `/${tenantSlug}/contact`;

  if (
    /^https?:\/\//i.test(url) ||
    url.startsWith("mailto:") ||
    url.startsWith("tel:") ||
    url.startsWith("#")
  ) {
    return url;
  }

  if (url.startsWith("/site/")) {
    return url.slice("/site".length);
  }

  const rootPath = "/" + tenantSlug;
  if (url === rootPath || ["/", "?", "#"].some((suffix) => url.startsWith(rootPath + suffix))) {
    return url;
  }

  const clean = url.replace(/^\/+/, "");
  return `/${tenantSlug}/${clean}`;
}

function isExternal(url = "") {
  return (
    /^https?:\/\//i.test(url) ||
    url.startsWith("mailto:") ||
    url.startsWith("tel:")
  );
}

function opensNewTab(url = "") {
  return /^https?:\/\//i.test(url);
}

function parseDate(value) {
  if (!value) return null;

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value, options = {}) {
  const date = parseDate(value);
  if (!date) return "";

  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...options,
  });
}

function formatTime(value) {
  const date = parseDate(value);
  if (!date) return "";

  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDay(value) {
  const date = parseDate(value);
  if (!date) return "—";

  return date.toLocaleDateString(undefined, {
    day: "2-digit",
  });
}

function formatMonth(value) {
  const date = parseDate(value);
  if (!date) return "TBA";

  return date.toLocaleDateString(undefined, {
    month: "short",
  });
}

function sectionImage(...paths) {
  const selected = paths.find(Boolean);
  return selected ? mediaUrl(selected) : fallbackImage;
}

function getApiError(error, fallback) {
  const data = error?.response?.data;
  const value =
    data?.detail ||
    data?.message ||
    data?.body ||
    data?.visitor_email ||
    data?.visitor_name;

  if (Array.isArray(value)) {
    return value.join(" ");
  }

  if (typeof value === "string") {
    return value;
  }

  return fallback;
}

function normalizeSiteData(payload = {}) {
  return {
    ...payload,
    tenant: payload.tenant || {},
    settings: payload.settings || {},
    courses: Array.isArray(payload.courses) ? payload.courses : [],
    announcements: Array.isArray(payload.announcements)
      ? payload.announcements
      : [],
    events: Array.isArray(payload.events) ? payload.events : [],
    upcoming_events: Array.isArray(payload.upcoming_events)
      ? payload.upcoming_events
      : [],
    achievements: Array.isArray(payload.achievements)
      ? payload.achievements
      : [],
  };
}

function SiteImage({ src, alt = "", ...props }) {
  const handleError = (event) => {
    event.currentTarget.onerror = null;
    event.currentTarget.src = fallbackImage;
  };

  return (
    <img
      {...props}
      src={src || fallbackImage}
      alt={alt}
      onError={handleError}
    />
  );
}

function ActionLink({ tenantSlug, url, label, variant = "primary" }) {
  if (!label) return null;
  const href = resolveActionUrl(tenantSlug, url);
  const external = isExternal(href);
  const newTab = opensNewTab(href);
  const classes = variant === "primary" ? primaryButtonClasses : secondaryButtonClasses;
  const content = <><span>{label}</span>{newTab && <ExternalLink size={15} aria-hidden="true" />}</>;
  return external || href.startsWith("#") ? (
    <a className={classes} href={href} target={newTab ? "_blank" : undefined} rel={newTab ? "noreferrer" : undefined}>{content}</a>
  ) : <Link className={classes} to={href}>{content}</Link>;
}

function SectionHeading({ eyebrow, title, text, align = "left" }) {
  return <div className={`site-section-heading ${align === "center" ? "is-centered" : ""}`}>
    {eyebrow && <p className="site-eyebrow">{eyebrow}</p>}
    <h2>{title}</h2>
    {text && <p className="site-section-description">{text}</p>}
  </div>;
}

function BrandMark({ name, logo, inverse = false }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase();
  return <span className={`site-brand-mark ${inverse ? "is-inverse" : ""}`}>
    {logo ? <SiteImage src={mediaUrl(logo)} alt="" decoding="async" /> : <span aria-hidden="true">{initials || "EC"}</span>}
  </span>;
}

function PublicHeader({ tenantSlug, name, logo, tenant }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const rootPath = `/${tenantSlug}`;
  const currentPath = location.pathname.replace(/\/+$/, "");
  const active = (item) => item.path ? currentPath.startsWith(`${rootPath}/${item.path}`) : currentPath === rootPath;
  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    const close = (event) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  return <header className="site-header">
    <a className="site-skip-link" href="#site-main">Skip to content</a>
    <div className="site-topbar"><div className="site-container">
      <span>Learning. Opportunity. A new beginning.</span>
      <div>{tenant.phone && <a href={`tel:${tenant.phone}`}><Phone size={12} aria-hidden="true" />{tenant.phone}</a>}{tenant.email && <a href={`mailto:${tenant.email}`}><Mail size={12} aria-hidden="true" />{tenant.email}</a>}</div>
    </div></div>
    <div className="site-container site-header-inner">
      <Link className="site-brand" to={rootPath} aria-label={`${name} home`}>
        <BrandMark name={name} logo={logo} /><span className="site-brand-text"><span className="site-brand-name">{name}</span><span className="site-brand-caption">Education & learning</span></span>
      </Link>
      <nav className="site-desktop-nav" aria-label="Primary navigation">
        {navItems.map((item) => <Link key={item.path || "home"} to={item.path ? `${rootPath}/${item.path}` : rootPath} className={active(item) ? "is-active" : undefined} aria-current={active(item) ? "page" : undefined}>{item.label}</Link>)}
      </nav>
      <ThemeSwitcher />
      <Link className="site-button site-button-primary site-header-cta" to={`${rootPath}/contact`}>Enquire now</Link>
      <button className="site-menu-toggle" type="button" onClick={() => setOpen((value) => !value)} aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="public-mobile-menu">{open ? <X size={21} /> : <Menu size={21} />}</button>
    </div>
    {open && <nav id="public-mobile-menu" className="site-mobile-menu site-container" aria-label="Mobile navigation">{navItems.map((item) => <Link key={item.path || "home"} to={item.path ? `${rootPath}/${item.path}` : rootPath} className={active(item) ? "is-active" : undefined} aria-current={active(item) ? "page" : undefined}>{item.label}</Link>)}</nav>}
  </header>;
}

function Hero({ settings, tenantSlug, centerName, tenant }) {
  const image = sectionImage(settings.hero_image, settings.banner_image);
  return <section className="site-hero">
    <div className="site-container site-hero-grid">
      <div className="site-hero-copy">
        <p className="site-eyebrow">{settings.hero_kicker || `Welcome to ${centerName}`}</p>
        <h1>{settings.hero_title || "Your next chapter starts here."}</h1>
        <p className="site-hero-description">{settings.hero_subtitle || `Explore courses at ${centerName}, discover your options and take the next step in your education. Our team can help with programs, schedules and enrollment.`}</p>
        <div className="site-actions"><ActionLink tenantSlug={tenantSlug} url={settings.hero_primary_url || "courses"} label={settings.hero_primary_label || "Explore our courses"} /><ActionLink tenantSlug={tenantSlug} url={settings.hero_secondary_url || "contact"} label={settings.hero_secondary_label || "Talk to our team"} variant="secondary" /></div>
        <div className="site-hero-topics"><span><BookOpen size={16} />Explore programs</span><span><CalendarDays size={16} />Find your schedule</span><span><MessageCircle size={16} />Ask a question</span></div>
      </div>
      <figure className="site-hero-visual">
        <SiteImage src={image} alt={settings.hero_image || settings.banner_image ? centerName : "Students learning together"} fetchPriority="high" decoding="async" />
        <figcaption><span className="site-visual-icon"><GraduationCap size={22} /></span><span><strong>{settings.tagline || "A place to learn. A path forward."}</strong><span>{tenant.address || `Discover your possibilities at ${centerName}.`}</span></span></figcaption>
      </figure>
    </div>
  </section>;
}

function AboutPreview({ settings, tenantSlug, centerName }) {
  const highlights = Array.isArray(settings.about_highlights) && settings.about_highlights.length ? settings.about_highlights : ["Explore courses and learning levels", "Ask about schedules and entry requirements", "Confirm fees before enrolling", "Connect with our team"];
  return <section className="site-section site-section-tinted" id="home-content"><div className="site-container site-about-grid">
    <div><SectionHeading eyebrow="Get to know us" title={settings.about_title || `About ${centerName}`} />
      <p className="site-about-copy">{settings.about_body || `${centerName} is a place to explore your next step in education. Browse our programs and speak with our team about your interests, current level and learning goals.`}</p>
      <Link className="site-text-link" to={`/${tenantSlug}/about`}>More about our center</Link>
    </div>
    {settings.about_image ? <div className="site-about-visual"><SiteImage src={mediaUrl(settings.about_image)} alt={centerName} loading="lazy" decoding="async" /><ul className="site-highlight-list">{highlights.slice(0, 4).map((item, index) => <li key={`${index}-${item}`}><CheckCircle2 size={17} aria-hidden="true" /><span>{item}</span></li>)}</ul></div> : <div className="site-about-panel"><span className="site-panel-icon"><GraduationCap size={24} /></span><h3>Make your next step an informed one.</h3><ul className="site-highlight-list">{highlights.slice(0, 4).map((item, index) => <li key={`${index}-${item}`}><CheckCircle2 size={17} aria-hidden="true" /><span>{item}</span></li>)}</ul></div>}
  </div></section>;
}

function CourseCard({ course, tenantSlug, centerName }) {
  const description = course.summary?.trim() || course.description?.trim() || `Explore ${course.title} at ${centerName}. Contact our team to discuss course content, your starting level and the next available class.`;
  return <article className="site-course-card">
    {course.image ? <div className="site-course-image"><SiteImage src={mediaUrl(course.image)} alt={course.title} loading="lazy" decoding="async" /></div> : <div className="site-course-heading"><span className="site-course-symbol"><BookOpen size={22} aria-hidden="true" /></span><span>Courses & programs</span></div>}
    <div className="site-course-body"><h3>{course.title}</h3><p className="site-course-description">{description}</p>
      <dl className="site-course-facts"><div><dt><Clock size={13} aria-hidden="true" />Duration</dt><dd>{course.duration || "Ask our team"}</dd></div><div><dt><GraduationCap size={14} aria-hidden="true" />Level</dt><dd>{course.level || "Discuss your level"}</dd></div><div><dt><BookOpen size={13} aria-hidden="true" />Format</dt><dd>{course.mode || "Confirm with us"}</dd></div></dl>
      <div className="site-course-bottom"><span><small>Course fees</small><strong>{course.price_label || "Contact for details"}</strong></span><ActionLink tenantSlug={tenantSlug} url={course.button_url || `contact?course=${encodeURIComponent(course.title)}`} label={course.button_label || "Enquire"} variant="secondary" /></div>
    </div>
  </article>;
}

function NewsCard({ item, tenantSlug }) {
  const detailUrl = `/${tenantSlug}/news/${item.slug}`;

  const image = (
    <SiteImage
      className="aspect-[16/8] w-full object-cover transition duration-300 group-hover:scale-[1.02]"
      src={sectionImage(item.image)}
      alt={item.title}
      loading="lazy"
      decoding="async"
    />
  );

  return (
    <article className="site-content-card group flex h-full flex-col overflow-hidden border border-slate-200/80 bg-white">
      <div className="relative overflow-hidden bg-slate-100">
        {item.slug ? (
          <Link to={detailUrl} aria-label={item.title}>
            {image}
          </Link>
        ) : (
          image
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/30 via-transparent to-transparent" />
      </div>

      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
          {item.published_at ? (
            <time dateTime={item.published_at}>
              {formatDate(item.published_at)}
            </time>
          ) : null}

          {item.category ? (
            <>
              <span className="h-1 w-1 rounded-full bg-slate-300" />
              <span
                style={{
                  color: "var(--site-primary)",
                }}
              >
                {item.category}
              </span>
            </>
          ) : null}
        </div>

        <h3 className="mt-3 text-xl font-bold tracking-tight text-slate-950">
          {item.slug ? (
            <Link className="transition hover:opacity-70" to={detailUrl}>
              {item.title}
            </Link>
          ) : (
            item.title
          )}
        </h3>

        {item.summary ? (
          <p className="mt-3 line-clamp-3 text-sm leading-6 text-slate-600">
            {item.summary}
          </p>
        ) : null}

        {item.slug ? (
          <Link
            className="mt-auto inline-flex items-center gap-2 pt-5 text-sm font-bold transition hover:gap-3"
            style={{ color: "var(--site-primary)" }}
            to={detailUrl}
          >
            Read article
          </Link>
        ) : null}
      </div>
    </article>
  );
}

function EventCard({ event, tenantSlug }) {
  const detailUrl =
    tenantSlug && event.slug
      ? `/${tenantSlug}/events/${event.slug}`
      : null;

  return (
    <article className="site-content-card group border border-slate-200/80 bg-white p-5">
      <div className="flex gap-4 sm:gap-5">
        <time
          className="flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-2xl text-center text-white shadow-lg"
          style={{ backgroundColor: "var(--site-primary)" }}
          dateTime={event.starts_at || undefined}
        >
          <span className="text-2xl font-bold leading-none">
            {formatDay(event.starts_at)}
          </span>
          <span className="mt-1 text-[11px] font-bold uppercase tracking-[0.14em] text-white/80">
            {formatMonth(event.starts_at)}
          </span>
        </time>

        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold tracking-tight text-slate-950">
            {detailUrl ? (
              <Link className="transition hover:opacity-70" to={detailUrl}>
                {event.title}
              </Link>
            ) : (
              event.title
            )}
          </h3>

          {event.summary || event.description ? (
            <p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-600">
              {event.summary || event.description}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs font-semibold text-slate-500">
            {event.starts_at ? (
              <span className="inline-flex items-center gap-1.5">
                <Clock size={14} />
                {formatTime(event.starts_at)}
              </span>
            ) : null}

            {event.location ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} />
                {event.location}
              </span>
            ) : null}
          </div>

          {detailUrl ? (
            <Link
              className="mt-4 inline-flex items-center gap-2 text-sm font-bold transition hover:gap-3"
              style={{
                color: "var(--site-primary)",
              }}
              to={detailUrl}
            >
              View event
            </Link>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function AchievementCard({ item }) {
  return (
    <article className="site-content-card group flex h-full flex-col overflow-hidden border border-slate-200/80 bg-white">
      <div className="relative overflow-hidden bg-slate-100">
        <SiteImage
          className="aspect-[16/8] w-full object-cover transition duration-300 group-hover:scale-[1.02]"
          src={sectionImage(item.image)}
          alt={item.title}
          loading="lazy"
          decoding="async"
        />

        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/35 via-transparent to-transparent" />

        <div className="absolute bottom-4 left-4">
          {item.metric_value ? (
            <div className="rounded-2xl border border-white/30 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
              <p
                className="text-2xl font-bold leading-none"
                style={{
                  color: "var(--site-primary)",
                }}
              >
                {item.metric_value}
              </p>

              {item.metric_label ? (
                <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.15em] text-slate-500">
                  {item.metric_label}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-lg">
              <Award size={23} />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <h3 className="text-xl font-bold tracking-tight text-slate-950">
          {item.title}
        </h3>

        {item.achieved_on ? (
          <time
            className="mt-2 text-xs font-bold uppercase tracking-[0.12em] text-slate-400"
            dateTime={item.achieved_on}
          >
            {formatDate(item.achieved_on)}
          </time>
        ) : null}

        {item.summary || item.description ? (
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-600">
            {item.summary || item.description}
          </p>
        ) : null}

        {item.summary && item.description ? (
          <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-600">
            {item.description}
          </p>
        ) : null}
      </div>
    </article>
  );
}

function ProgramOverview({ data, tenantSlug, preview = false }) {
  const courses = preview ? data.courses.slice(0, 3) : data.courses;
  return <>
    <div className="site-heading-row"><SectionHeading eyebrow="Courses & programs" title="Find your next step." text={`Explore learning opportunities at ${data.tenant.name}. Ask us which program fits your goals.`} />{preview && courses.length > 0 && <Link className={outlineButtonClasses} to={`/${tenantSlug}/courses`}>View all courses</Link>}</div>
    {courses.length ? <div className="site-card-grid">{courses.map((course) => <CourseCard key={course.id} course={course} tenantSlug={tenantSlug} centerName={data.tenant.name} />)}</div> : <div className="site-program-guidance"><span className="site-panel-icon"><BookOpen size={25} aria-hidden="true" /></span><div><h3>Let’s find the right course for you.</h3><p>Tell us what you would like to study. Our team can share current programs, explain entry levels and help you plan around available class times.</p></div><Link className={primaryButtonClasses} to={`/${tenantSlug}/contact`}>Ask about courses</Link></div>}
  </>;
}

function AdmissionsGuide({ tenantSlug }) {
  const steps = [
    { icon: <BookOpen size={18} />, title: "Explore your options", text: "Choose a program that matches your interests and goals." },
    { icon: <MessageCircle size={18} />, title: "Speak with our team", text: "Check the entry level, class schedule and current fees." },
    { icon: <CheckCircle2 size={18} />, title: "Plan your enrollment", text: "Confirm the documents and next steps for your chosen course." },
  ];
  const questions = [
    ["How do I choose a course?", "Tell us what you want to learn and your current experience. Our team can explain the available programs and help you decide which level to ask about."],
    ["Where can I find fees and class times?", "Course cards show published details. For current fees, start dates and available places, contact our team with the name of the program you are interested in."],
    ["What do I need to enroll?", "Entry requirements and registration documents depend on the program. Please confirm them with our team before enrolling or planning a visit."],
  ];
  return <section className="site-section"><div className="site-container site-guide-grid">
    <div><SectionHeading eyebrow="Getting started" title="A clear path to enrollment." text="A little guidance makes the next step easier." /><ul className="site-enrollment-steps">{steps.map((step) => <li key={step.title}><span>{step.icon}</span><div><h3>{step.title}</h3><p>{step.text}</p></div></li>)}</ul></div>
    <div className="site-faq"><p className="site-eyebrow">Good to know</p><h3>Before you get started</h3>{questions.map(([question, answer]) => <details key={question}><summary>{question}<span aria-hidden="true">+</span></summary><p>{answer}</p></details>)}<p className="site-faq-contact">Have another question? <Link className="site-text-link" to={`/${tenantSlug}/contact`}>Talk to our team</Link></p></div>
  </div></section>;
}

function HomePage({ data, tenantSlug }) {
  const settings = data.settings;
  const featuredEvents = (data.upcoming_events.length ? data.upcoming_events : data.events).slice(0, 3);
  return <main id="site-main" tabIndex={-1}>
    <Hero settings={settings} tenantSlug={tenantSlug} centerName={data.tenant.name} tenant={data.tenant} />
    <div className="site-quicklinks"><div className="site-container">
      <Link to={`/${tenantSlug}/courses`}><BookOpen size={19} /><span><strong>Explore our programs</strong><span>Courses, levels and learning options</span></span></Link>
      <Link to={`/${tenantSlug}/contact`}><CalendarDays size={19} /><span><strong>Plan your enrollment</strong><span>Ask about schedules, fees and admissions</span></span></Link>
      {data.tenant.phone ? <a href={`tel:${data.tenant.phone}`}><Phone size={19} /><span><strong>Speak with our team</strong><span>{data.tenant.phone}</span></span></a> : <Link to={`/${tenantSlug}/contact`}><MessageCircle size={19} /><span><strong>We’re here to help</strong><span>Send us your questions</span></span></Link>}
    </div></div>
    <section className="site-section"><div className="site-container"><ProgramOverview data={data} tenantSlug={tenantSlug} preview /></div></section>
    <AboutPreview settings={settings} tenantSlug={tenantSlug} centerName={data.tenant.name} />
    <AdmissionsGuide tenantSlug={tenantSlug} />
    {data.announcements.length > 0 && <section className="site-section site-section-tinted"><div className="site-container"><div className="site-heading-row"><SectionHeading eyebrow="From our center" title="News & announcements" text="The latest published updates from our learning community." /><Link className={outlineButtonClasses} to={`/${tenantSlug}/news`}>All news</Link></div><div className="site-card-grid">{data.announcements.slice(0, 3).map((item) => <NewsCard key={item.id} item={item} tenantSlug={tenantSlug} />)}</div></div></section>}
    {featuredEvents.length > 0 && <section className="site-section"><div className="site-container"><div className="site-heading-row"><SectionHeading eyebrow="What’s happening" title="Events at our center" text="Activities, important dates and opportunities to connect." /><Link className={outlineButtonClasses} to={`/${tenantSlug}/events`}>All events</Link></div><div className="site-events-grid">{featuredEvents.map((event) => <EventCard key={event.id} event={event} tenantSlug={tenantSlug} />)}</div></div></section>}
    {data.achievements.length > 0 && <section className="site-section site-section-tinted"><div className="site-container"><div className="site-heading-row"><SectionHeading eyebrow="Our community" title="Milestones & achievements" /><Link className={outlineButtonClasses} to={`/${tenantSlug}/achievements`}>All achievements</Link></div><div className="site-card-grid">{data.achievements.slice(0, 3).map((item) => <AchievementCard key={item.id} item={item} />)}</div></div></section>}
    <ContactCta settings={settings} tenantSlug={tenantSlug} />
  </main>;
}

function PageShell({ title, image, children, eyebrow = "Discover", description }) {
  const { tenantSlug } = useParams();
  return <>
    <section className="site-page-heading"><div className="site-container"><div><div className="site-breadcrumb"><Link to={`/${tenantSlug}`}>Home</Link><span aria-hidden="true">/</span><span>{eyebrow}</span></div><h1>{title}</h1>{description && <p>{description}</p>}</div>{image && image !== fallbackImage && <SiteImage src={image} alt="" decoding="async" />}</div></section>
    <main id="site-main" className="site-page-content" tabIndex={-1}><div className="site-container">{children}</div></main>
  </>;
}

function AboutPage({ data }) {
  const settings = data.settings;
  const highlights = Array.isArray(settings.about_highlights) ? settings.about_highlights : [];
  return <PageShell title={settings.about_title || `About ${data.tenant.name}`} image={sectionImage(settings.about_image, settings.banner_image)} eyebrow="About our center" description={settings.tagline || "A place to learn. A path forward."}>
    <div className="site-about-page-grid"><article className="site-surface"><span className="site-panel-icon"><GraduationCap size={25} /></span><h2>Get to know {data.tenant.name}</h2><p className="site-about-copy">{settings.about_body || `Explore learning opportunities at ${data.tenant.name}. Speak with our team about programs, your current level and the next step in your education.`}</p>{settings.about_image && <SiteImage className="site-about-page-image" src={mediaUrl(settings.about_image)} alt={data.tenant.name} loading="lazy" />}</article><aside className="site-surface"><h2>Your next step</h2><ul className="site-highlight-list">{highlights.map((item, index) => <li key={`${index}-${item}`}><CheckCircle2 size={17} /><span>{item}</span></li>)}</ul><p className="site-section-description">Browse our programs or get in touch to discuss your learning goals.</p><div className="site-actions"><ActionLink tenantSlug={data.tenant.slug} url="courses" label="Explore courses" /><ActionLink tenantSlug={data.tenant.slug} url="contact" label="Get in touch" variant="secondary" /></div></aside></div>
  </PageShell>;
}

function CoursesPage({ data, tenantSlug }) {
  return <PageShell title="Courses & programs" eyebrow="Learning opportunities" description="Compare your options, check the details and speak with us about the right starting point.">
    <ProgramOverview data={data} tenantSlug={tenantSlug} />
  </PageShell>;
}

function NewsPage({ data, tenantSlug }) {
  return (
    <PageShell
      title="News and announcements"
      image={sectionImage(data.settings.banner_image, data.settings.hero_image)}
      eyebrow="Stay informed"
    >
      {data.announcements.length ? (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {data.announcements.map((item) => (
            <NewsCard key={item.id} item={item} tenantSlug={tenantSlug} />
          ))}
        </div>
      ) : (
        <EmptyState label="No announcements have been published yet." />
      )}
    </PageShell>
  );
}

function FormField({
  label,
  textarea = false,
  className = "",
  required,
  ...props
}) {
  const Component = textarea ? "textarea" : "input";

  return (
    <label className={`block ${className}`}>
      <span className="mb-2 block text-sm font-semibold text-slate-700">
        {label}
        {required ? <span className="ml-1 text-red-500">*</span> : null}
      </span>

      <Component
        {...props}
        required={required}
        className={`${inputClasses} ${textarea ? "min-h-32 resize-y" : ""}`}
      />
    </label>
  );
}

function CommentSection({ comments = [], tenantSlug, postSlug }) {
  const [items, setItems] = useState(comments);
  const [form, setForm] = useState({
    visitor_name: "",
    visitor_email: "",
    body: "",
    website: "",
  });
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setItems(Array.isArray(comments) ? comments : []);
  }, [comments]);

  const update = (field, value) => {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setStatus("");
    setError("");
    setSubmitting(true);

    try {
      await instance.post(
        `/public/sites/${tenantSlug}/announcements/${postSlug}/comments/`,
        form,
      );

      setStatus("Thank you. Your comment was submitted for review.");

      setForm({
        visitor_name: "",
        visitor_email: "",
        body: "",
        website: "",
      });
    } catch (err) {
      setError(
        getApiError(
          err,
          "Your comment could not be submitted. Please try again.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto mt-10 grid max-w-4xl gap-6">
      <div className="rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p
              className="text-xs font-bold uppercase tracking-[0.16em]"
              style={{
                color: "var(--site-primary)",
              }}
            >
              Discussion
            </p>

            <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">
              Comments
            </h2>
          </div>

          <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-500">
            {items.length}
          </span>
        </div>

        <div className="mt-6 grid gap-4">
          {items.map((comment) => (
            <article
              key={comment.id}
              className="rounded-2xl border border-slate-100 bg-slate-50/80 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-950">
                  {comment.visitor_name}
                </h3>

                <time
                  className="text-xs font-medium text-slate-400"
                  dateTime={comment.created_at}
                >
                  {formatDate(comment.created_at)}
                </time>
              </div>

              <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">
                {comment.body}
              </p>
            </article>
          ))}

          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
              No approved comments yet. Start the conversation.
            </div>
          ) : null}
        </div>
      </div>

      <ValidatedForm
        className="rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8"
        onSubmit={submit}
      >
        <p
          className="text-xs font-bold uppercase tracking-[0.16em]"
          style={{ color: "var(--site-primary)" }}
        >
          Join the conversation
        </p>

        <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">
          Leave a comment
        </h2>

        <p className="mt-2 text-sm leading-6 text-slate-500">
          Your comment will appear after it has been reviewed.
        </p>

        <div className="sr-only" aria-hidden="true">
          <input
            tabIndex="-1"
            autoComplete="off"
            value={form.website}
            onChange={(event) => update("website", event.target.value)}
          />
        </div>

        <div aria-live="polite">
          {status ? (
            <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-700">
              {status}
            </div>
          ) : null}

          {error ? (
            <div className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700">
              {error}
            </div>
          ) : null}
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <FormField
            label="Your name"
            required
            autoComplete="name"
            placeholder="Enter your name"
            value={form.visitor_name}
            onChange={(event) => update("visitor_name", event.target.value)}
          />

          <FormField
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="Optional"
            value={form.visitor_email}
            onChange={(event) => update("visitor_email", event.target.value)}
          />
        </div>

        <FormField
          className="mt-4"
          label="Comment"
          textarea
          required
          placeholder="Write your comment..."
          value={form.body}
          onChange={(event) => update("body", event.target.value)}
        />

        <button
          className={`${primaryButtonClasses} mt-5 w-full sm:w-auto`}
          style={{
            backgroundColor: "var(--site-primary)",
          }}
          type="submit"
          disabled={submitting}
        >
          {submitting ? (
            <LoaderCircle className="animate-spin" size={17} />
          ) : (
            <Send size={17} />
          )}

          {submitting ? "Submitting..." : "Submit comment"}
        </button>
      </ValidatedForm>
    </section>
  );
}

function NewsDetailPage({ data, post, comments, tenantSlug, postSlug }) {
  const item = post;

  if (!item) {
    return (
      <PageShell
        title="Announcement"
        image={sectionImage(data.settings.banner_image)}
        eyebrow="News"
      >
        <EmptyState label="This announcement could not be found." />
      </PageShell>
    );
  }

  return (
    <PageShell
      title={item.title}
      image={sectionImage(item.image, data.settings.banner_image)}
      eyebrow={item.category || "Announcement"}
    >
      <article className="mx-auto max-w-4xl rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-10">
        <div className="mb-6 flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-500">
          {item.published_at ? (
            <time dateTime={item.published_at}>
              {formatDate(item.published_at)}
            </time>
          ) : null}

          {item.category ? (
            <>
              <span className="h-1 w-1 rounded-full bg-slate-300" />
              <span
                className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold uppercase tracking-[0.12em]"
                style={{
                  color: "var(--site-primary)",
                }}
              >
                {item.category}
              </span>
            </>
          ) : null}
        </div>

        {item.summary ? (
          <p
            className="mb-8 border-l-4 pl-5 text-lg font-medium leading-8 text-slate-700 sm:text-xl"
            style={{
              borderColor: "var(--site-primary)",
            }}
          >
            {item.summary}
          </p>
        ) : null}

        <div className="whitespace-pre-line text-base leading-8 text-slate-700 sm:text-lg">
          {item.body}
        </div>
      </article>

      <CommentSection
        comments={comments}
        tenantSlug={tenantSlug}
        postSlug={postSlug}
      />
    </PageShell>
  );
}

function EventsPage({ data, tenantSlug }) {
  const now = Date.now();

  const upcoming = [...data.events]
    .filter((event) => {
      const date = parseDate(event.starts_at);
      return date && date.getTime() >= now;
    })
    .sort(
      (a, b) =>
        new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
    );

  const past = [...data.events]
    .filter((event) => {
      const date = parseDate(event.starts_at);
      return date && date.getTime() < now;
    })
    .sort(
      (a, b) =>
        new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime(),
    );

  const undated = data.events.filter((event) => !parseDate(event.starts_at));

  return (
    <PageShell
      title="Events"
      image={sectionImage(data.settings.banner_image, data.settings.hero_image)}
      eyebrow="Join us"
    >
      <section>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p
              className="text-xs font-bold uppercase tracking-[0.16em]"
              style={{
                color: "var(--site-primary)",
              }}
            >
              What is coming next
            </p>

            <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              Upcoming events
            </h2>
          </div>

          <span className="rounded-full bg-white px-4 py-2 text-sm font-bold text-slate-500 shadow-sm">
            {upcoming.length + undated.length} events
          </span>
        </div>

        {upcoming.length || undated.length ? (
          <div className="grid gap-5 lg:grid-cols-2">
            {[...upcoming, ...undated].map((event) => (
              <EventCard key={event.id} event={event} tenantSlug={tenantSlug} />
            ))}
          </div>
        ) : (
          <EmptyState label="There are no upcoming events yet." />
        )}
      </section>

      <section className="mt-16">
        <div className="mb-6">
          <p
            className="text-xs font-bold uppercase tracking-[0.16em]"
            style={{ color: "var(--site-primary)" }}
          >
            Previous activities
          </p>

          <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Past events
          </h2>
        </div>

        {past.length ? (
          <div className="grid gap-5 lg:grid-cols-2">
            {past.map((event) => (
              <EventCard key={event.id} event={event} tenantSlug={tenantSlug} />
            ))}
          </div>
        ) : (
          <EmptyState label="There are no past events yet." />
        )}
      </section>
    </PageShell>
  );
}

function EventDetailPage({ data, event }) {
  if (!event) {
    return (
      <PageShell
        title="Event"
        image={sectionImage(data.settings.banner_image)}
        eyebrow="Events"
      >
        <EmptyState label="This event could not be found." />
      </PageShell>
    );
  }

  return (
    <PageShell
      title={event.title}
      image={sectionImage(event.image, data.settings.banner_image)}
      eyebrow="Event details"
    >
      <article className="mx-auto max-w-4xl rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-10">
        <div className="mb-8 grid gap-3 sm:grid-cols-3">
          {event.starts_at ? (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <CalendarDays
                size={19}
                style={{
                  color: "var(--site-primary)",
                }}
              />
              <p className="mt-3 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                Date
              </p>
              <p className="mt-1 text-sm font-bold text-slate-800">
                {formatDate(event.starts_at)}
              </p>
            </div>
          ) : null}

          {event.starts_at ? (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <Clock
                size={19}
                style={{
                  color: "var(--site-primary)",
                }}
              />
              <p className="mt-3 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                Time
              </p>
              <p className="mt-1 text-sm font-bold text-slate-800">
                {formatTime(event.starts_at)}
              </p>
            </div>
          ) : null}

          {event.location ? (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <MapPin
                size={19}
                style={{
                  color: "var(--site-primary)",
                }}
              />
              <p className="mt-3 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                Location
              </p>
              <p className="mt-1 text-sm font-bold text-slate-800">
                {event.location}
              </p>
            </div>
          ) : null}
        </div>

        {event.summary ? (
          <p
            className="mb-7 border-l-4 pl-5 text-lg font-medium leading-8 text-slate-700 sm:text-xl"
            style={{
              borderColor: "var(--site-primary)",
            }}
          >
            {event.summary}
          </p>
        ) : null}

        <div className="whitespace-pre-line text-base leading-8 text-slate-700 sm:text-lg">
          {event.description}
        </div>
      </article>
    </PageShell>
  );
}

function AchievementsPage({ data }) {
  return (
    <PageShell
      title="Achievements"
      image={sectionImage(data.settings.banner_image, data.settings.hero_image)}
      eyebrow="Celebrating success"
    >
      {data.achievements.length ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {data.achievements.map((item) => (
            <AchievementCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <EmptyState label="No achievements have been published yet." />
      )}
    </PageShell>
  );
}

function ContactItem({ icon, children, href }) {
  const content = (
    <>
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
        style={{ backgroundColor: "var(--site-primary)" }}
      >
        {icon}
      </span>

      <span className="min-w-0 break-words text-sm font-semibold leading-6 text-slate-700">
        {children}
      </span>
    </>
  );

  if (href) {
    return (
      <a
        className="flex items-center gap-4 rounded-2xl border border-slate-100 bg-slate-50 p-4 transition hover:border-slate-200 hover:bg-white hover:shadow-sm"
        href={href}
      >
        {content}
      </a>
    );
  }

  return (
    <div className="flex items-center gap-4 rounded-2xl border border-slate-100 bg-slate-50 p-4">
      {content}
    </div>
  );
}

function ContactDetails({ settings, tenant }) {
  return (
    <div className="rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8">
      <p
        className="text-xs font-bold uppercase tracking-[0.16em]"
        style={{ color: "var(--site-primary)" }}
      >
        Contact information
      </p>

      <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">
        We would love to hear from you
      </h2>

      {settings.contact_body ? (
        <p className="mt-4 whitespace-pre-line text-sm leading-7 text-slate-600">
          {settings.contact_body}
        </p>
      ) : null}

      <div className="mt-7 grid gap-3">
        {tenant.phone ? (
          <ContactItem href={`tel:${tenant.phone}`} icon={<Phone size={18} />}>
            {tenant.phone}
          </ContactItem>
        ) : null}

        {tenant.email ? (
          <ContactItem
            href={`mailto:${tenant.email}`}
            icon={<Mail size={18} />}
          >
            {tenant.email}
          </ContactItem>
        ) : null}

        {tenant.address ? (
          <ContactItem icon={<MapPin size={18} />}>
            {tenant.address}
          </ContactItem>
        ) : null}

        {settings.office_hours ? (
          <ContactItem icon={<Clock size={18} />}>
            {settings.office_hours}
          </ContactItem>
        ) : null}
      </div>

      {settings.map_url ? (
        <a
          className={`${primaryButtonClasses} mt-7`}
          href={settings.map_url}
          target="_blank"
          rel="noreferrer"
          style={{
            backgroundColor: "var(--site-primary)",
          }}
        >
          Open in maps
          <ExternalLink size={16} />
        </a>
      ) : null}
    </div>
  );
}

function ContactForm({ tenantSlug, source = "contact", compact = false, initialSubject = "" }) {
  const [form, setForm] = useState({
    visitor_name: "",
    visitor_email: "",
    visitor_phone: "",
    subject: initialSubject,
    message: "",
    source,
    website: "",
  });
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const update = (field, value) => {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setStatus("");
    setError("");
    setSubmitting(true);

    try {
      await instance.post(`/public/sites/${tenantSlug}/inquiries/`, {
        ...form,
        source,
      });

      setStatus(
        "Your message was sent successfully. We will get back to you soon.",
      );

      setForm({
        visitor_name: "",
        visitor_email: "",
        visitor_phone: "",
        subject: initialSubject,
        message: "",
        source,
        website: "",
      });
    } catch (err) {
      setError(
        getApiError(err, "Your message could not be sent. Please try again."),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ValidatedForm
      className={
        compact
          ? "space-y-4"
          : "rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8"
      }
      onSubmit={submit}
    >
      {!compact ? (
        <>
          <p
            className="text-xs font-bold uppercase tracking-[0.16em]"
            style={{
              color: "var(--site-primary)",
            }}
          >
            Send an inquiry
          </p>

          <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">
            Send us a message
          </h2>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            Complete the form and our team will respond as soon as possible.
          </p>
        </>
      ) : null}

      <div className="sr-only" aria-hidden="true">
        <input
          tabIndex="-1"
          autoComplete="off"
          value={form.website}
          onChange={(event) => update("website", event.target.value)}
        />
      </div>

      <div aria-live="polite">
        {status ? (
          <div
            className={`rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-700 ${
              compact ? "" : "mt-5"
            }`}
          >
            {status}
          </div>
        ) : null}

        {error ? (
          <div
            className={`rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700 ${
              compact ? "" : "mt-5"
            }`}
          >
            {error}
          </div>
        ) : null}
      </div>

      <div className={compact ? "" : "mt-6"}>
        <FormField
          label="Your name"
          required
          autoComplete="name"
          placeholder="Enter your full name"
          value={form.visitor_name}
          disabled={submitting}
          onChange={(event) => update("visitor_name", event.target.value)}
        />
      </div>

      <div className={`grid gap-4 ${compact ? "" : "mt-4 sm:grid-cols-2"}`}>
        <FormField
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="name@example.com"
          value={form.visitor_email}
          disabled={submitting}
          onChange={(event) => update("visitor_email", event.target.value)}
        />

        <FormField
          label="Phone number"
          type="tel"
          autoComplete="tel"
          placeholder="Your phone number"
          value={form.visitor_phone}
          disabled={submitting}
          onChange={(event) => update("visitor_phone", event.target.value)}
        />
      </div>

      <FormField
        className={compact ? "" : "mt-4"}
        label="Subject"
        placeholder="How can we help?"
        value={form.subject}
        disabled={submitting}
        onChange={(event) => update("subject", event.target.value)}
      />

      <FormField
        className={compact ? "" : "mt-4"}
        label="Message"
        textarea
        required
        placeholder="Write your message..."
        value={form.message}
        disabled={submitting}
        onChange={(event) => update("message", event.target.value)}
      />

      <button
        className={`${primaryButtonClasses} w-full ${compact ? "" : "mt-5"}`}
        style={{
          backgroundColor: "var(--site-primary)",
        }}
        type="submit"
        disabled={submitting}
      >
        {submitting ? (
          <LoaderCircle className="animate-spin" size={17} />
        ) : (
          <Send size={17} />
        )}

        {submitting ? "Sending..." : "Send message"}
      </button>
    </ValidatedForm>
  );
}

function ContactPage({ data, tenantSlug }) {
  const location = useLocation();
  const course = (new URLSearchParams(location.search).get("course") || "").slice(0, 220);
  return <PageShell title={data.settings.contact_title || "Let’s plan your next step."} eyebrow="Contact & admissions" description="Ask about a program, confirm class details or tell us how we can help.">
    <div className="grid gap-5 lg:grid-cols-[0.85fr_1.15fr]"><ContactDetails settings={data.settings} tenant={data.tenant} /><ContactForm key={`${tenantSlug}-${course}`} tenantSlug={tenantSlug} initialSubject={course ? `Course inquiry: ${course}` : ""} /></div>
  </PageShell>;
}

function ContactCta({ settings, tenantSlug }) {
  return <section className="site-contact-cta"><div className="site-container"><div><p className="site-eyebrow">Let’s talk about your future</p><h2>{settings.contact_title || "Ready to take the next step?"}</h2><p>{settings.contact_body || "Ask us about programs, fees, class times and enrollment. We’ll help you find the information you need."}</p></div><div className="site-cta-actions"><Link className="site-button site-button-light" to={`/${tenantSlug}/contact`}><MessageCircle size={16} />Contact our team</Link>{settings.contact_phone && <a href={`tel:${settings.contact_phone}`}><Phone size={14} />{settings.contact_phone}</a>}</div></div></section>;
}

function ChatWidget({ settings, tenantSlug }) {
  const [open, setOpen] = useState(false);

  if (!settings.chat_enabled) return null;

  return (
    <div className="fixed bottom-5 right-4 z-50 sm:bottom-6 sm:right-6">
      {open ? (
        <div className="site-chat-enter mb-4 max-h-[calc(100svh-7rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-[1.75rem] border border-slate-200 bg-white shadow-2xl shadow-slate-900/20">
          <div
            className="relative overflow-hidden p-5 text-white"
            style={{
              backgroundColor: "var(--site-primary)",
            }}
          >
            <div className="absolute -right-8 -top-8 h-28 w-28 rounded-full bg-white/10" />

            <div className="relative flex items-start justify-between gap-4">
              <div>
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-white/15">
                  <MessageCircle size={20} />
                </div>

                <h2 className="text-base font-bold">
                  {settings.chat_title || "Need help?"}
                </h2>

                {settings.chat_welcome_message ? (
                  <p className="mt-1 text-xs leading-5 text-white/75">
                    {settings.chat_welcome_message}
                  </p>
                ) : null}
              </div>

              <button
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white transition hover:bg-white/20"
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close chat"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          <div className="p-5">
            <ContactForm tenantSlug={tenantSlug} source="chat" compact />

            {settings.whatsapp_number ||
            settings.telegram_url ||
            settings.messenger_url ? (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <p className="mb-3 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                  Or connect through
                </p>

                <div className="flex flex-wrap gap-2">
                  {settings.whatsapp_number ? (
                    <a
                      className="rounded-full bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
                      href={`https://wa.me/${settings.whatsapp_number.replace(
                        /[^\d]/g,
                        "",
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      WhatsApp
                    </a>
                  ) : null}

                  {settings.telegram_url ? (
                    <a
                      className="rounded-full bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700 transition hover:bg-sky-100"
                      href={settings.telegram_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Telegram
                    </a>
                  ) : null}

                  {settings.messenger_url ? (
                    <a
                      className="rounded-full bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
                      href={settings.messenger_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Messenger
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <button
        className="group relative flex h-14 w-14 items-center justify-center rounded-full text-white shadow-xl transition duration-300 hover:-translate-y-1 hover:scale-105 hover:shadow-2xl sm:h-16 sm:w-16"
        type="button"
        onClick={() => setOpen((value) => !value)}
        style={{
          backgroundColor: "var(--site-primary)",
        }}
        aria-label={open ? "Close chat" : "Open chat"}
        aria-expanded={open}
      >
        <span className="absolute inset-0 rounded-full ring-4 ring-white/30 transition group-hover:ring-8" />

        {open ? <X size={23} /> : <MessageCircle size={25} />}
      </button>
    </div>
  );
}

function PublicFooter({ name, logo, settings, tenant, tenantSlug }) {
  return <footer className="site-footer"><div className="site-container">
    <div className="site-footer-grid"><div><Link className="site-brand" to={`/${tenantSlug}`}><BrandMark name={name} logo={logo} inverse /><span className="site-brand-name">{name}</span></Link><p>{settings.footer_note || `Explore programs, ask questions and plan your next step with ${name}.`}</p></div>
    <div><h2>Explore</h2><nav aria-label="Footer navigation">{navItems.map((item) => <Link key={item.path || "home"} to={item.path ? `/${tenantSlug}/${item.path}` : `/${tenantSlug}`}>{item.label}</Link>)}</nav></div>
    <div><h2>Get in touch</h2><div className="site-footer-contact">{tenant.phone && <a href={`tel:${tenant.phone}`}><Phone size={15} /><span>{tenant.phone}</span></a>}{tenant.email && <a href={`mailto:${tenant.email}`}><Mail size={15} /><span>{tenant.email}</span></a>}{tenant.address && <p><MapPin size={15} /><span>{tenant.address}</span></p>}{settings.office_hours && <p><Clock size={15} /><span>{settings.office_hours}</span></p>}{!tenant.phone && !tenant.email && !tenant.address && <Link to={`/${tenantSlug}/contact`}>Send our team a message</Link>}</div></div></div>
    <div className="site-footer-bottom"><span>© {new Date().getFullYear()} {name}. All rights reserved.</span><span className="inline-flex items-center gap-3"><span>Powered by</span><Link to="/" aria-label="AsanLink Edu sign in"><BrandLogo appearance="dark" width={120} /></Link></span></div>
  </div></footer>;
}

function EmptyState({ label }) {
  const { tenantSlug } = useParams();
  return <div className="site-empty"><span className="site-panel-icon"><BookOpen size={23} /></span><h2>{label}</h2><p>For current information, please get in touch with our team.</p><Link className={outlineButtonClasses} to={`/${tenantSlug}/contact`}>Contact our center</Link></div>;
}

function LoadingState() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-white text-slate-700 shadow-xl shadow-slate-900/10">
          <LoaderCircle className="animate-spin" size={28} />
        </div>

        <p className="mt-5 text-sm font-semibold text-slate-600">
          Loading website...
        </p>

        <p className="mt-1 text-xs text-slate-400">Please wait a moment</p>
      </div>
    </div>
  );
}

function ErrorState({ message }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-[2rem] border border-slate-200 bg-white p-8 text-center shadow-xl shadow-slate-900/[0.06]">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-500">
          <X size={24} />
        </div>

        <h1 className="mt-5 text-xl font-bold text-slate-950">
          Page unavailable
        </h1>

        <p className="mt-3 text-sm leading-6 text-slate-600">{message}</p>
      </div>
    </div>
  );
}

export default function PublicSite({ page }) {
  const { tenantSlug, postSlug, eventSlug } = useParams();
  const location = useLocation();

  const [data, setData] = useState(null);
  const [post, setPost] = useState(null);
  const [comments, setComments] = useState([]);
  const [eventDetail, setEventDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (location.hash) {
      const timeout = window.setTimeout(() => {
        const element = document.getElementById(location.hash.replace("#", ""));

        element?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 50);

      return () => window.clearTimeout(timeout);
    }

    window.scrollTo({
      top: 0,
      left: 0,
      behavior: "auto",
    });

    return undefined;
  }, [location.pathname, location.hash]);

  useEffect(() => {
    let mounted = true;

    setLoading(true);
    setError("");
    setData(null);

    instance
      .get(`/public/sites/${tenantSlug}/`)
      .then((response) => {
        if (mounted) {
          setData(normalizeSiteData(response.data));
        }
      })
      .catch(() => {
        if (mounted) {
          setError("This public website is currently unavailable.");
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [tenantSlug]);

  useEffect(() => {
    if (page !== "news-detail" || !postSlug) {
      setPost(null);
      setComments([]);
      return undefined;
    }

    let mounted = true;

    setPost(null);
    setComments([]);

    instance
      .get(`/public/sites/${tenantSlug}/announcements/${postSlug}/`)
      .then((response) => {
        if (mounted) {
          setPost(response.data.post || null);
          setComments(response.data.comments || []);
        }
      })
      .catch(() => {
        if (mounted) {
          setPost(null);
          setComments([]);
        }
      });

    return () => {
      mounted = false;
    };
  }, [page, postSlug, tenantSlug]);

  useEffect(() => {
    if (page !== "event-detail" || !eventSlug) {
      setEventDetail(null);
      return undefined;
    }

    let mounted = true;

    setEventDetail(null);

    instance
      .get(`/public/sites/${tenantSlug}/events/${eventSlug}/`)
      .then((response) => {
        if (mounted) {
          setEventDetail(response.data.event || null);
        }
      })
      .catch(() => {
        if (mounted) {
          setEventDetail(null);
        }
      });

    return () => {
      mounted = false;
    };
  }, [eventSlug, page, tenantSlug]);

  const seo = useMemo(() => {
    if (!data) return {};

    const settings = data.settings;

    const currentPost =
      post || data.announcements.find((item) => item.slug === postSlug);

    const currentEvent =
      eventDetail || data.events.find((item) => item.slug === eventSlug);

    if (page === "news-detail" && currentPost) {
      return {
        title:
          currentPost.seo_title || `${currentPost.title} | ${data.tenant.name}`,
        description:
          currentPost.seo_description ||
          currentPost.summary ||
          settings.seo_description,
        image:
          currentPost.image || settings.social_image || settings.hero_image,
        type: "article",
      };
    }

    if (page === "event-detail" && currentEvent) {
      return {
        title:
          currentEvent.seo_title ||
          `${currentEvent.title} | ${data.tenant.name}`,
        description:
          currentEvent.seo_description ||
          currentEvent.summary ||
          settings.seo_description,
        image:
          currentEvent.image || settings.social_image || settings.hero_image,
        type: "article",
      };
    }

    const pageTitles = {
      about: `About ${data.tenant.name}`,
      courses: `Courses and Programs | ${data.tenant.name}`,
      news: `News and Announcements | ${data.tenant.name}`,
      events: `Events | ${data.tenant.name}`,
      achievements: `Achievements | ${data.tenant.name}`,
      contact: `Contact ${data.tenant.name}`,
    };

    return {
      title: pageTitles[page] || settings.seo_title || data.tenant.name,
      description: settings.seo_description || settings.hero_subtitle,
      keywords: settings.seo_keywords,
      image:
        settings.social_image || settings.hero_image || settings.banner_image,
      type: "website",
    };
  }, [data, eventDetail, eventSlug, page, post, postSlug]);

  useEffect(() => {
    if (!seo.title) return;

    const canonical = absoluteUrl(location.pathname);
    const image = seo.image ? absoluteUrl(mediaUrl(seo.image)) : "";

    document.title = seo.title;

    updateMeta("description", seo.description);
    updateMeta("keywords", seo.keywords);
    updateMeta("robots", "index,follow");

    updateMeta("og:title", seo.title, "property");
    updateMeta("og:description", seo.description, "property");
    updateMeta("og:image", image, "property");
    updateMeta("og:url", canonical, "property");
    updateMeta("og:type", seo.type || "website", "property");

    updateMeta("twitter:card", "summary_large_image");
    updateMeta("twitter:title", seo.title);
    updateMeta("twitter:description", seo.description);
    updateMeta("twitter:image", image);

    updateLink("canonical", canonical);
  }, [location.pathname, seo]);

  if (loading) {
    return <LoadingState />;
  }

  if (error || !data) {
    return <ErrorState message={error || "Public website not found."} />;
  }

  const settings = data.settings;
  const name = data.tenant.name || settings.center_name || "Education Center";

  const logo = settings.brand_logo || settings.tenant_logo;

  const rootStyle = {
    "--site-primary": settings.primary_color || "#0f766e",
    "--site-accent": settings.accent_color || "#f59e0b",
  };

  const selectedPost =
    post || data.announcements.find((item) => item.slug === postSlug);

  const selectedEvent =
    eventDetail || data.events.find((item) => item.slug === eventSlug);

  return (
    <div
      className="public-site min-h-screen bg-white font-sans text-slate-900 antialiased selection:bg-[var(--site-primary)] selection:text-white"
      style={rootStyle}
    >


      <PublicHeader tenantSlug={tenantSlug} name={name} logo={logo} tenant={data.tenant} />

      <div key={location.pathname} className="site-page-enter">
        {page === "home" ? (
          <HomePage data={data} tenantSlug={tenantSlug} />
        ) : null}

        {page === "about" ? <AboutPage data={data} /> : null}

        {page === "courses" ? <CoursesPage data={data} tenantSlug={tenantSlug} /> : null}

        {page === "news" ? (
          <NewsPage data={data} tenantSlug={tenantSlug} />
        ) : null}

        {page === "news-detail" ? (
          <NewsDetailPage
            data={data}
            post={selectedPost}
            comments={comments}
            tenantSlug={tenantSlug}
            postSlug={postSlug}
          />
        ) : null}

        {page === "events" ? (
          <EventsPage data={data} tenantSlug={tenantSlug} />
        ) : null}

        {page === "event-detail" ? (
          <EventDetailPage data={data} event={selectedEvent} />
        ) : null}

        {page === "achievements" ? <AchievementsPage data={data} /> : null}

        {page === "contact" ? (
          <ContactPage data={data} tenantSlug={tenantSlug} />
        ) : null}
      </div>

      <PublicFooter
        name={name}
        logo={logo}
        settings={settings}
        tenant={data.tenant}
        tenantSlug={tenantSlug}
      />

      <ChatWidget settings={settings} tenantSlug={tenantSlug} />
    </div>
  );
}
