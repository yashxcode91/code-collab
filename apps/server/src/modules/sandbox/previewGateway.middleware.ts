import { Router, Request, Response, NextFunction } from 'express';
import { AUTH_COOKIE_NAME } from '../../utils/jwt';
import { parsePreviewPath, previewGateway } from './previewGateway.service';

export const previewGatewayRouter = Router();

const hasPreviewCredentials = (req: Request, rawUrl: string): boolean => {
  const queryToken = new URL(rawUrl, 'http://localhost').searchParams.get('token');
  if (queryToken && queryToken.trim().length > 0) return true;
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  const cookieHeader = req.headers.cookie;
  if (cookieHeader && cookieHeader.includes(`${AUTH_COOKIE_NAME}=`)) return true;
  return false;
};

previewGatewayRouter.all('*', async (req: Request, res: Response, next: NextFunction) => {
  const urlToParse = req.originalUrl || req.url;
  const parsed = parsePreviewPath(urlToParse);

  if (!parsed) {
    next();
    return;
  }

  // Enforce trailing slash for root routes so relative resource paths in HTML resolve cleanly
  const pathWithoutQuery = urlToParse.split('?')[0];
  const queryPart = urlToParse.includes('?') ? urlToParse.slice(urlToParse.indexOf('?')) : '';

  if (
    (pathWithoutQuery === `/preview/${parsed.projectId}` ||
      (parsed.port && pathWithoutQuery === `/preview/${parsed.projectId}/${parsed.port}`)) &&
    !pathWithoutQuery.endsWith('/')
  ) {
    res.redirect(302, `${pathWithoutQuery}/${queryPart}`);
    return;
  }

  if (!hasPreviewCredentials(req, urlToParse)) {
    res.status(401).send(
      previewGateway.renderErrorHtml(
        'Preview Authorization Required',
        'A valid workspace session or preview token is required to access this sandbox preview.'
      )
    );
    return;
  }

  // Authenticate preview access (query token, auth header, or session cookie)
  const isAuthorized = await previewGateway.authenticatePreviewRequest(
    req,
    parsed.projectId
  );

  if (!isAuthorized) {
    res.status(403).send(
      previewGateway.renderErrorHtml(
        'Workspace Owner Only',
        'Preview privileges are reserved for the workspace owner.'
      )
    );
    return;
  }

  await previewGateway.handleProxyRequest(req, res, parsed);
});
