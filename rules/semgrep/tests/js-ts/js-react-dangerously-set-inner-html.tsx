// @ts-nocheck
/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-react-dangerously-set-inner-html.yml.
// Each annotation comment applies to the line directly below it.
import React from "react";
import DOMPurify from "isomorphic-dompurify";

const BANNER_HTML = "<strong>Welcome</strong> to the blog";

export function PostBody({ post }) {
  // ruleid: js-react-dangerously-set-inner-html
  return <div dangerouslySetInnerHTML={{ __html: post.body }} />;
}

export function Comment({ comment }) {
  // ruleid: js-react-dangerously-set-inner-html
  return <p className="comment" dangerouslySetInnerHTML={{ __html: comment }} />;
}

export function Rendered({ md }) {
  // ruleid: js-react-dangerously-set-inner-html
  return <section dangerouslySetInnerHTML={{ __html: renderMarkdown(md) }}></section>;
}

export function Banner() {
  // ok: js-react-dangerously-set-inner-html
  return <p dangerouslySetInnerHTML={{ __html: BANNER_HTML }} />;
}

export function Literal() {
  // ok: js-react-dangerously-set-inner-html
  return <p dangerouslySetInnerHTML={{ __html: "<em>fixed text</em>" }} />;
}

export function Cleaned({ post }) {
  // ok: js-react-dangerously-set-inner-html
  return <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(post.body) }} />;
}

export function PlainText({ post }) {
  // ok: js-react-dangerously-set-inner-html
  return <div>{post.body}</div>;
}
