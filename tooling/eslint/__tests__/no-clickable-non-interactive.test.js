"use strict";

const test = require("node:test");
const { RuleTester } = require("eslint");
const tsParser = require("@typescript-eslint/parser");
const rule = require("../rules/no-clickable-non-interactive");

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
  },
});

const options = [{ containers: ["Box", "HStack", "VStack", "Card", "div", "span"], pressableHelpers: ["pressableProps"] }];
const error = [{ messageId: "clickableNonInteractive" }];

test("almadar/no-clickable-non-interactive", () => {
  ruleTester.run("no-clickable-non-interactive", rule, {
    valid: [
      { code: "const a = <Box {...pressableProps(go)} />;", options },
      { code: "const a = <Card onClick={go} {...pressableProps(go)} />;", options },
      { code: "const a = <div role='button' onClick={go} onKeyDown={key} />;", options },
      { code: "const a = <Button onClick={go} />;", options },
      { code: "const a = <Box className='x' />;", options },
    ],
    invalid: [
      { code: "const a = <Box onClick={go} />;", options, errors: error },
      { code: "const a = <div onClick={go} role='button' />;", options, errors: error },
      { code: "const a = <span onClick={go} onKeyDown={key} />;", options, errors: error },
      { code: "const a = <HStack onClick={go} {...other} />;", options, errors: error },
    ],
  });
});
