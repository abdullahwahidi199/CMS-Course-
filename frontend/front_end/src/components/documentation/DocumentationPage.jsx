import { useState } from "react";
import { useTheme } from "../../theme/useTheme";
import { Navigate, useParams } from "react-router-dom";
import { documentationArticles, getArticleBySlug } from "../../data/documentationContent";
import DocumentationArticle from "./DocumentationArticle";
import DocumentationLayout from "./DocumentationLayout";
import { slugToPath } from "./documentationUtils";

export default function DocumentationPage() {
  const { slug } = useParams();
  const [query, setQuery] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { isDark: darkMode, toggleTheme } = useTheme();

  if (!slug) {
    return <Navigate to={slugToPath(documentationArticles[0].slug)} replace />;
  }

  const article = getArticleBySlug(slug);

  return (
    <DocumentationLayout
      activeSlug={article.slug}
      article={article}
      query={query}
      onQueryChange={setQuery}
      sidebarOpen={sidebarOpen}
      onSidebarOpen={() => setSidebarOpen(true)}
      onSidebarClose={() => setSidebarOpen(false)}
      darkMode={darkMode}
      onDarkModeToggle={toggleTheme}
    >
      <DocumentationArticle article={article} query={query} darkMode={darkMode} />
    </DocumentationLayout>
  );
}
