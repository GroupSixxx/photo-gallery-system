import type { RouteObject } from 'react-router-dom';

/**
 * Feature route contract. Each feature owns `features/<feature>/routes.tsx`
 * and exports a `FeatureRoutes` object with its public (unauthenticated) and
 * protected (authenticated) route objects. The foundation router statically
 * composes these lists once; feature owners only edit their own route file.
 */
export interface FeatureRoutes {
  public: RouteObject[];
  protected: RouteObject[];
}

export const EMPTY_FEATURE_ROUTES: FeatureRoutes = Object.freeze({
  public: [],
  protected: [],
});
