-- Migration 0003: Enable Row Level Security (RLS) on all 8 tables,
-- create SECURITY DEFINER permission functions, and apply access-control policies.

-- ==========================================
-- Enable RLS on All 8 Approved Tables
-- ==========================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.albums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.album_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.album_members ENABLE ROW LEVEL SECURITY;

-- ==========================================
-- Non-Recursive SECURITY DEFINER Helper Functions
-- ==========================================

-- Returns true if the current caller can view the album (public, owner, or accepted member).
-- Admin status intentionally does NOT grant access to private albums.
CREATE OR REPLACE FUNCTION public.can_access_album(p_album_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.albums a
        WHERE a.id = p_album_id
          AND (
              a.visibility = 'public'
              OR a.owner_id = auth.uid()
              OR EXISTS (
                  SELECT 1
                  FROM public.album_members m
                  WHERE m.album_id = a.id
                    AND m.user_id = auth.uid()
                    AND m.accepted_at IS NOT NULL
              )
          )
    );
$$;

-- Returns true if the current authenticated caller can upload/modify photos in the album.
CREATE OR REPLACE FUNCTION public.can_contribute_to_album(p_album_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.albums a
        WHERE a.id = p_album_id
          AND (
              a.owner_id = auth.uid()
              OR EXISTS (
                  SELECT 1
                  FROM public.album_members m
                  WHERE m.album_id = a.id
                    AND m.user_id = auth.uid()
                    AND m.permission = 'contributor'
                    AND m.accepted_at IS NOT NULL
              )
          )
    );
$$;

-- Returns true if the current authenticated caller owns the album.
CREATE OR REPLACE FUNCTION public.is_album_owner(p_album_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.albums a
        WHERE a.id = p_album_id
          AND a.owner_id = auth.uid()
    );
$$;

-- Returns true if the current authenticated caller has role = 'admin'.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
    );
$$;

-- Reads a profile's current role without triggering profiles RLS recursion.
CREATE OR REPLACE FUNCTION public.get_profile_role(p_user_id UUID)
RETURNS VARCHAR
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.role
    FROM public.profiles p
    WHERE p.id = p_user_id;
$$;

-- Returns true if the current caller can access the album containing p_photo_id.
CREATE OR REPLACE FUNCTION public.can_access_photo(p_photo_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.photos ph
        WHERE ph.id = p_photo_id
          AND public.can_access_album(ph.album_id)
    );
$$;

-- Returns true if the current authenticated caller owns the album containing p_photo_id.
CREATE OR REPLACE FUNCTION public.is_photo_album_owner(p_photo_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.photos ph
        WHERE ph.id = p_photo_id
          AND public.is_album_owner(ph.album_id)
    );
$$;

-- Returns true if caller participates in or can view an accessible album associated with p_profile_id.
CREATE OR REPLACE FUNCTION public.can_view_profile(p_profile_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        auth.uid() = p_profile_id
        OR public.is_admin()
        OR EXISTS (
            SELECT 1
            FROM public.albums a
            WHERE a.owner_id = p_profile_id
              AND public.can_access_album(a.id)
        )
        OR EXISTS (
            SELECT 1
            FROM public.album_members m
            WHERE m.user_id = p_profile_id
              AND m.accepted_at IS NOT NULL
              AND public.can_access_album(m.album_id)
        )
        OR EXISTS (
            SELECT 1
            FROM public.comments c
            WHERE c.user_id = p_profile_id
              AND public.can_access_photo(c.photo_id)
        );
$$;

-- ==========================================
-- 1. Policies: public.profiles
-- ==========================================
-- Users can read their own profile, admins can read profiles for system reports,
-- and callers can read profiles of owners/accepted members/commenters on albums they can access.
CREATE POLICY profiles_select_policy
    ON public.profiles
    FOR SELECT
    TO anon, authenticated
    USING (public.can_view_profile(id));

-- Users can insert only their own profile with role strictly fixed to 'user'.
CREATE POLICY profiles_insert_own_policy
    ON public.profiles
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id AND role = 'user');

-- Users can update only their own profile and cannot promote themselves to admin.
CREATE POLICY profiles_update_own_policy
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (
        auth.uid() = id
        AND role = public.get_profile_role(id)
    );

-- ==========================================
-- 2. Policies: public.albums
-- ==========================================
-- Guests and users can view public albums; owners and accepted members can view private albums.
CREATE POLICY albums_select_policy
    ON public.albums
    FOR SELECT
    TO anon, authenticated
    USING (public.can_access_album(id));

-- Registered users can create albums owned by themselves.
CREATE POLICY albums_insert_owner_policy
    ON public.albums
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() IS NOT NULL AND owner_id = auth.uid());

-- Only the album owner can update album details, visibility, or ownership.
CREATE POLICY albums_update_owner_policy
    ON public.albums
    FOR UPDATE
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

-- Only the album owner can delete their album (controlled workflow handles photos first).
CREATE POLICY albums_delete_owner_policy
    ON public.albums
    FOR DELETE
    TO authenticated
    USING (owner_id = auth.uid());

-- ==========================================
-- 3. Policies: public.photos
-- ==========================================
-- Photos are visible only to callers who can access the parent album.
CREATE POLICY photos_select_policy
    ON public.photos
    FOR SELECT
    TO anon, authenticated
    USING (public.can_access_album(album_id));

-- Only the album owner or an accepted contributor can upload photos to the album.
CREATE POLICY photos_insert_contributor_policy
    ON public.photos
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND uploaded_by = auth.uid()
        AND public.can_contribute_to_album(album_id)
    );

-- Album owners can update any photo in their album; contributors can update their own uploads.
CREATE POLICY photos_update_policy
    ON public.photos
    FOR UPDATE
    TO authenticated
    USING (
        public.is_album_owner(album_id)
        OR (uploaded_by = auth.uid() AND public.can_contribute_to_album(album_id))
    )
    WITH CHECK (
        public.is_album_owner(album_id)
        OR (uploaded_by = auth.uid() AND public.can_contribute_to_album(album_id))
    );

-- Album owners can delete any photo in their album; contributors can delete their own uploads.
CREATE POLICY photos_delete_policy
    ON public.photos
    FOR DELETE
    TO authenticated
    USING (
        public.is_album_owner(album_id)
        OR (uploaded_by = auth.uid() AND public.can_contribute_to_album(album_id))
    );

-- ==========================================
-- 4. Policies: public.comments
-- ==========================================
-- Comments can be read by callers who can access the associated photo's album.
CREATE POLICY comments_select_policy
    ON public.comments
    FOR SELECT
    TO anon, authenticated
    USING (public.can_access_photo(photo_id));

-- Authenticated users with album access can create comments as themselves.
CREATE POLICY comments_insert_policy
    ON public.comments
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND user_id = auth.uid()
        AND public.can_access_photo(photo_id)
    );

-- Only the comment author (while retaining album access) can edit their comment.
CREATE POLICY comments_update_author_policy
    ON public.comments
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid() AND public.can_access_photo(photo_id))
    WITH CHECK (user_id = auth.uid() AND public.can_access_photo(photo_id));

-- Comment authors (with album access) or the parent album owner can delete comments.
CREATE POLICY comments_delete_policy
    ON public.comments
    FOR DELETE
    TO authenticated
    USING (
        (user_id = auth.uid() AND public.can_access_photo(photo_id))
        OR public.is_photo_album_owner(photo_id)
    );

-- ==========================================
-- 5. Policies: public.album_shares
-- ==========================================
-- Only the album owner can view, create, revoke/update, and delete share records.
-- Guest share-link verification happens via backend validation against token_hash.
CREATE POLICY album_shares_select_owner_policy
    ON public.album_shares
    FOR SELECT
    TO authenticated
    USING (public.is_album_owner(album_id));

CREATE POLICY album_shares_insert_owner_policy
    ON public.album_shares
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND created_by = auth.uid()
        AND public.is_album_owner(album_id)
    );

CREATE POLICY album_shares_update_owner_policy
    ON public.album_shares
    FOR UPDATE
    TO authenticated
    USING (public.is_album_owner(album_id))
    WITH CHECK (public.is_album_owner(album_id));

CREATE POLICY album_shares_delete_owner_policy
    ON public.album_shares
    FOR DELETE
    TO authenticated
    USING (public.is_album_owner(album_id));

-- ==========================================
-- 6. Policies: public.notifications
-- ==========================================
-- Notifications can be read and updated (e.g., marked read) only by their recipient.
-- Inserts are performed by trusted backend/service-role operations.
CREATE POLICY notifications_select_recipient_policy
    ON public.notifications
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY notifications_update_recipient_policy
    ON public.notifications
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- ==========================================
-- 7. Policies: public.activity_logs
-- ==========================================
-- Ordinary users cannot read or write activity_logs; writes happen via trusted backend operations.
-- Admins may read activity logs for system reports.
CREATE POLICY activity_logs_select_admin_policy
    ON public.activity_logs
    FOR SELECT
    TO authenticated
    USING (public.is_admin());

-- ==========================================
-- 8. Policies: public.album_members
-- ==========================================
-- Owners see all memberships/invites; invitees see their own records (pending or accepted);
-- accepted members see other accepted members of albums they can access.
CREATE POLICY album_members_select_policy
    ON public.album_members
    FOR SELECT
    TO authenticated
    USING (
        public.is_album_owner(album_id)
        OR user_id = auth.uid()
        OR (accepted_at IS NOT NULL AND public.can_access_album(album_id))
    );

-- Only album owners can invite/add members.
CREATE POLICY album_members_insert_owner_policy
    ON public.album_members
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_album_owner(album_id));

-- Album owners can update member permissions; invited users can update their own row (e.g. accept invite),
-- with trg_album_members_protect_update blocking non-owners from altering permission/album/user.
CREATE POLICY album_members_update_policy
    ON public.album_members
    FOR UPDATE
    TO authenticated
    USING (public.is_album_owner(album_id) OR user_id = auth.uid())
    WITH CHECK (public.is_album_owner(album_id) OR user_id = auth.uid());

-- Album owners can remove members; invited/member users can decline or leave.
CREATE POLICY album_members_delete_policy
    ON public.album_members
    FOR DELETE
    TO authenticated
    USING (public.is_album_owner(album_id) OR user_id = auth.uid());
