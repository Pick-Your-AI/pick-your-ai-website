/*
 * Page content is lazy-loaded, except the home page and the small builder loading shell. The home
 * page is where most visits start: in the entry bundle it renders as soon as that arrives, without
 * waiting for one more request.
 */
import { createBrowserRouter, type RouteObject } from 'react-router';
import { Layout } from '../components/layout';
import { RouteError } from '../pages/RouteError';
import BuilderRoute from '../features/builder/BuilderRoute';
import HomePage from '../pages/HomePage';

const page = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
  Component: (await load()).default,
});

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, Component: HomePage },
      { path: 'ascii-study', lazy: page(() => import('../pages/AsciiStudyPage')) },
      { path: 'builder', Component: BuilderRoute },
      { path: 'catalog', lazy: page(() => import('../features/catalog/CatalogIndexPage')) },
      { path: 'catalog/:kindSlug', lazy: page(() => import('../features/catalog/SelectionPage')) },
      {
        path: 'catalog/:kindSlug/:itemSlug',
        lazy: page(() => import('../features/catalog/ComponentDetailPage')),
      },
      { path: 'compare', lazy: page(() => import('../pages/ComparePage')) },
      { path: 'templates', lazy: page(() => import('../pages/TemplatesPage')) },
      { path: 'summary', lazy: page(() => import('../pages/BuildSummaryPage')) },
      { path: 'builds', lazy: page(() => import('../pages/MyBuildsPage')) },
      { path: 'shared', lazy: page(() => import('../pages/SharedBuildPage')) },
      { path: 'methodology', lazy: page(() => import('../pages/MethodologyPage')) },
      { path: 'about', lazy: page(() => import('../pages/AboutPage')) },
      { path: 'team', lazy: page(() => import('../pages/TeamPage')) },
      { path: 'legal', lazy: page(() => import('../pages/LegalPage')) },
      { path: '*', lazy: page(() => import('../pages/NotFoundPage')) },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
